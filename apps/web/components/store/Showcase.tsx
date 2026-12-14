"use client";

// Quadro de sabores (fatias do festival) e galeria de fotos das encomendas.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { StoreCakeTable, StoreFaq, StoreFlavor, StoreGalleryPhoto } from "@/lib/store";
import { formatBRL } from "@/lib/store";
import { IMG_WIDTH, imgSrc } from "@/lib/img";
import { IconClose, IconPlus, IconWhatsapp, Reveal } from "./ui";
import { ZoomImage } from "./ZoomImage";

// Miniatura do sabor: as fotos oficiais (/brand/sabores/x.jpg) são quadros com
// as camadas explicadas; no cartão vai só o recorte do bolo (/brand/sabores/mini/x.jpg)
// e o quadro completo abre ao tocar. Foto enviada pelo gestor usa ela mesma.
function flavorThumb(url: string): string {
  return url.startsWith("/brand/sabores/") && !url.includes("/mini/")
    ? url.replace("/brand/sabores/", "/brand/sabores/mini/")
    : imgSrc(url, IMG_WIDTH.card);
}

export type FlavorSlice = { price: number; soldOut: boolean };

export function FlavorsSection({
  flavors,
  heading,
  footer,
  sliceOf,
  onSlice,
}: {
  flavors?: StoreFlavor[];
  heading: React.ReactNode;
  footer?: React.ReactNode;
  /** Fatia à venda deste sabor (estoque da fábrica), se houver. */
  sliceOf?: (flavor: string) => FlavorSlice | null;
  onSlice?: (flavor: string) => void;
}) {
  const list = (flavors ?? []).filter((f) => f.name.trim());
  const withPhoto = list.filter((f) => f.photo_url);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    if (open === null) return;
    const n = withPhoto.length;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
      if (e.key === "ArrowRight") setOpen((i) => (i === null ? i : (i + 1) % n));
      if (e.key === "ArrowLeft") setOpen((i) => (i === null ? i : (i - 1 + n) % n));
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, withPhoto.length]);

  if (list.length === 0) return null;
  const current = open !== null ? withPhoto[open] : null;
  const step = (d: number) => setOpen((i) => (i === null ? i : (i + d + withPhoto.length) % withPhoto.length));

  return (
    <section className="space-y-7">
      <Reveal>{heading}</Reveal>
      <p className="-mt-3 text-center text-sm text-[var(--muted)]">
        Toque no sabor para ver todas as camadas do recheio
        {list.some((f) => sliceOf?.(f.name)) ? " — e peça a fatia para retirar." : "."}
      </p>
      <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 sm:gap-4 lg:grid-cols-6 xl:grid-cols-7">
        {list.map((f, i) => (
          <Reveal key={`${f.name}-${i}`} delay={(i % 6) * 50} className="h-full">
            <div className="flex h-full flex-col">
            <button
              type="button"
              disabled={!f.photo_url}
              onClick={() => f.photo_url && setOpen(withPhoto.indexOf(f))}
              style={{ "--fx-delay": `${(i * 1.3) % 7.5}s` } as React.CSSProperties}
              className="fx-spotlight fx-card-gleam group block w-full flex-1 overflow-hidden rounded-3xl border border-[var(--line)] bg-[var(--surface)] text-left shadow-sm transition duration-500 hover:-translate-y-1.5 hover:shadow-xl disabled:cursor-default"
            >
              {f.photo_url ? (
                <div className="relative aspect-square overflow-hidden bg-[var(--accent-soft)]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={flavorThumb(f.photo_url)}
                    alt={f.name}
                    loading="lazy"
                    onError={(e) => {
                      const full = imgSrc(f.photo_url!, IMG_WIDTH.card);
                      if (e.currentTarget.src !== new URL(full, location.href).href) e.currentTarget.src = full;
                    }}
                    className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.06]"
                  />
                  <span className="absolute bottom-1.5 right-1.5 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm sm:text-[11px]">
                    Ver camadas
                  </span>
                </div>
              ) : (
                <div className="flex aspect-square items-center justify-center bg-[var(--accent-soft)] text-3xl">🍰</div>
              )}
              <p className="bg-[var(--accent)] px-2 py-2 text-center text-[11px] font-bold uppercase leading-tight tracking-wide text-[var(--accent-ink)] sm:text-xs">
                {f.name}
              </p>
            </button>
            {(() => {
              const sl = sliceOf?.(f.name);
              if (!sl || !onSlice) return null;
              return (
                <button
                  type="button"
                  disabled={sl.soldOut}
                  onClick={() => onSlice(f.name)}
                  className="mt-1.5 w-full rounded-full border border-[var(--accent)] bg-[var(--surface)] px-2 py-1.5 text-[11px] font-semibold text-[var(--accent-text)] transition hover:bg-[var(--accent-soft)] disabled:border-[var(--line)] disabled:text-[var(--muted)] sm:text-xs"
                >
                  {sl.soldOut ? "Fatia esgotada" : `+ Fatia ${formatBRL(sl.price)}`}
                </button>
              );
            })()}
            </div>
          </Reveal>
        ))}
      </div>
      {footer}

      {current && typeof document !== "undefined" && createPortal(
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/85 p-3 backdrop-blur-sm animate-fade-in sm:p-6"
          onClick={() => setOpen(null)}
          // A janela fica no <body>, mas o React repassa os toques para a página
          // embaixo — sem isto, deslizar a foto trocava a aba da loja.
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
        >
          <button
            aria-label="Fechar"
            onClick={() => setOpen(null)}
            className="absolute right-3 top-3 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            <IconClose className="h-5 w-5" />
          </button>
          {withPhoto.length > 1 && (
            <>
              <button
                aria-label="Sabor anterior"
                onClick={(e) => { e.stopPropagation(); step(-1); }}
                className="absolute left-2 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-2xl text-white hover:bg-white/25 sm:left-4"
              >
                ‹
              </button>
              <button
                aria-label="Próximo sabor"
                onClick={(e) => { e.stopPropagation(); step(1); }}
                className="absolute right-2 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-2xl text-white hover:bg-white/25 sm:right-4"
              >
                ›
              </button>
            </>
          )}
          <figure className="max-h-full max-w-4xl" onClick={(e) => e.stopPropagation()}>
            <ZoomImage
              key={current.photo_url}
              src={imgSrc(current.photo_url!, IMG_WIDTH.hero)}
              alt={`${current.name}: camadas do recheio`}
              className="max-h-[80vh] w-auto max-w-full object-contain"
              onSwipe={(d) => step(d)}
            />
            <figcaption className="pt-3 text-center text-sm text-white/85">
              {(() => {
                const sl = sliceOf?.(current.name);
                if (!sl || sl.soldOut || !onSlice) return null;
                return (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(null);
                      onSlice(current.name);
                    }}
                    className="mb-3 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-ink)] shadow-lg"
                  >
                    + Pedir fatia de {current.name} · {formatBRL(sl.price)}
                  </button>
                );
              })()}
              <span className="block">
              {current.name} · {(open ?? 0) + 1} de {withPhoto.length}
              </span>
              <span className="block text-xs text-white/55">Use dois dedos (ou toque duas vezes) para dar zoom</span>
            </figcaption>
          </figure>
        </div>,
        document.body
      )}
    </section>
  );
}

export function GallerySection({ photos, heading }: { photos?: StoreGalleryPhoto[]; heading: React.ReactNode }) {
  const list = (photos ?? []).filter((p) => p.url);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
      if (e.key === "ArrowRight") setOpen((i) => (i === null ? i : (i + 1) % list.length));
      if (e.key === "ArrowLeft") setOpen((i) => (i === null ? i : (i - 1 + list.length) % list.length));
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, list.length]);

  if (list.length === 0) return null;
  const current = open !== null ? list[open] : null;

  return (
    <section className="space-y-7">
      <Reveal>{heading}</Reveal>
      {/* Celular: carrossel com deslize; computador: mosaico. */}
      <div
        className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:block sm:columns-3 sm:gap-4 sm:space-y-4 sm:overflow-visible sm:px-0 lg:columns-4 [&::-webkit-scrollbar]:hidden"
        onTouchStart={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
      >
        {list.map((p, i) => (
          <button
            key={`${p.url}-${i}`}
            onClick={() => setOpen(i)}
            style={{ "--fx-delay": `${(i * 1.7) % 7.5}s` } as React.CSSProperties}
            className="fx-spotlight fx-card-gleam group relative w-[72%] shrink-0 snap-center overflow-hidden rounded-3xl bg-[var(--accent-soft)] text-left shadow-sm transition duration-500 hover:-translate-y-1 hover:shadow-xl sm:mb-4 sm:block sm:w-full sm:break-inside-avoid"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imgSrc(p.url, IMG_WIDTH.large)}
              alt={p.caption || "Foto da confeitaria"}
              loading="lazy"
              className="aspect-[4/5] w-full object-cover transition duration-700 group-hover:scale-[1.04] sm:aspect-auto"
            />
            {p.caption && (
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-4 pb-3 pt-10 text-sm font-medium text-white">
                {p.caption}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Renderizado direto no <body>: dentro da página, efeitos com transform
          faziam a janela abrir lá no topo, fora da tela. */}
      {current && typeof document !== "undefined" && createPortal(
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm animate-fade-in"
          onClick={() => setOpen(null)}
          // A janela fica no <body>, mas o React repassa os toques para a página
          // embaixo — sem isto, deslizar a foto trocava a aba da loja.
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
        >
          <button
            aria-label="Fechar"
            onClick={() => setOpen(null)}
            className="absolute right-4 top-4 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            <IconClose className="h-5 w-5" />
          </button>
          <figure className="max-h-full max-w-3xl" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imgSrc(current.url, IMG_WIDTH.hero)} alt={current.caption || ""} className="max-h-[82vh] w-auto max-w-full rounded-2xl object-contain" />
            {current.caption && <figcaption className="pt-3 text-center text-sm text-white/85">{current.caption}</figcaption>}
          </figure>
        </div>,
        document.body
      )}
    </section>
  );
}

// Tabela de bolos: um cartão por formato (Redondos, Quadrados…), com foto,
// tamanhos, rendimento e preço; cada linha abre o WhatsApp já com o pedido.
export function CakeTablesSection({
  tables,
  note,
  heading,
  orderLink,
  onPick,
  canAdd,
}: {
  tables?: StoreCakeTable[];
  note?: string;
  heading: React.ReactNode;
  orderLink: (text: string) => string;
  /** Abre o tamanho para escolher o sabor e pôr no pedido ("tabela:i:j"). */
  onPick?: (ref: string) => void;
  canAdd?: (ref: string) => boolean;
}) {
  // Guarda a posição original: o site e o servidor se entendem por ela.
  const list = (tables ?? [])
    .map((t, idx) => ({ ...t, idx }))
    .filter((t) => t.title.trim() && t.sizes.length > 0);
  if (list.length === 0) return null;
  return (
    <section className="space-y-7">
      <Reveal>{heading}</Reveal>
      <div className="grid gap-5 lg:grid-cols-2">
        {list.map((t, i) => (
          <Reveal key={`${t.title}-${i}`} delay={i * 100}>
            <div
              style={{ "--fx-delay": `${i * 2.4}s` } as React.CSSProperties}
              className="fx-spotlight flex h-full flex-col overflow-hidden rounded-[32px] border border-[var(--line)] bg-[var(--surface)] shadow-sm transition duration-500 hover:-translate-y-1 hover:shadow-xl"
            >
              {t.photo_url && (
                <div className="fx-card-gleam group relative aspect-[16/10] shrink-0 overflow-hidden bg-[var(--accent-soft)]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={imgSrc(t.photo_url, IMG_WIDTH.card)} alt={`Bolo ${t.title}`} loading="lazy" className="absolute inset-0 h-full w-full object-cover transition duration-700 group-hover:scale-[1.05]" />
                  <span className="absolute left-4 top-4 rounded-full bg-[var(--accent)] px-4 py-1.5 font-[family-name:var(--font-display)] text-lg font-semibold italic text-[var(--accent-ink)] shadow-lg">
                    {t.title}
                  </span>
                </div>
              )}
              <ul className="flex flex-1 flex-col justify-center gap-2.5 p-4 sm:p-6">
                {!t.photo_url && (
                  <li className="font-[family-name:var(--font-display)] text-2xl font-semibold italic text-[var(--accent-text)]">{t.title}</li>
                )}
                {t.sizes.map((size, j) => {
                  const ref = `tabela:${t.idx}:${j}`;
                  if (onPick && canAdd?.(ref))
                    return (
                      <li key={j}>
                        <button
                          type="button"
                          onClick={() => onPick(ref)}
                          className="group flex w-full items-center gap-3 rounded-2xl border border-[var(--line)] bg-[var(--bg)] px-4 py-3 text-left transition duration-300 hover:-translate-y-0.5 hover:border-[var(--accent)] hover:shadow-md"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-bold uppercase tracking-wide">{size.label}</span>
                            {size.detail && <span className="block text-xs uppercase tracking-wider text-[var(--muted)]">{size.detail}</span>}
                          </span>
                          <span
                            style={{ "--fx-delay": `${(i * 3 + j) * 0.55}s` } as React.CSSProperties}
                            className="fx-shine fx-price-glow shrink-0 rounded-xl bg-[#ffc72c] px-3 py-1.5 font-[family-name:var(--font-display)] text-lg font-bold text-[#3b1a10]"
                          >
                            {formatBRL(size.price)}
                          </span>
                          <span className="shrink-0 rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-ink)] transition group-hover:brightness-110">
                            + Pedir
                          </span>
                        </button>
                      </li>
                    );
                  return (
                  <li key={j}>
                    <a
                      href={orderLink(
                        `Olá! Quero encomendar um bolo ${t.title.toLowerCase().replace(/s$/, "")} ${size.label}${
                          size.detail ? ` (${size.detail})` : ""
                        } — ${formatBRL(size.price)}.`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex items-center gap-3 rounded-2xl border border-[var(--line)] bg-[var(--bg)] px-4 py-3 transition duration-300 hover:-translate-y-0.5 hover:border-[var(--accent)] hover:shadow-md"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-bold uppercase tracking-wide">{size.label}</span>
                        {size.detail && <span className="block text-xs uppercase tracking-wider text-[var(--muted)]">{size.detail}</span>}
                      </span>
                      <span
                        style={{ "--fx-delay": `${(i * 3 + j) * 0.55}s` } as React.CSSProperties}
                        className="fx-shine fx-price-glow shrink-0 rounded-xl bg-[#ffc72c] px-3 py-1.5 font-[family-name:var(--font-display)] text-lg font-bold text-[#3b1a10]"
                      >
                        {formatBRL(size.price)}
                      </span>
                      <IconWhatsapp className="hidden h-5 w-5 shrink-0 text-[#25d366] opacity-60 transition group-hover:opacity-100 sm:block" />
                    </a>
                  </li>
                  );
                })}
              </ul>
            </div>
          </Reveal>
        ))}
      </div>
      {onPick && list.some((t) => t.sizes.some((_, j) => canAdd?.(`tabela:${t.idx}:${j}`))) && (
        <p className="text-center text-xs text-[var(--muted)]">Toque no tamanho, escolha o sabor e ele vai para o seu pedido.</p>
      )}
      {note?.trim() && <p className="text-center text-xs text-[var(--muted)]">{note}</p>}
    </section>
  );
}

// Perguntas frequentes (sanfona): uma aberta por vez.
export function FaqSection({ items, heading }: { items?: StoreFaq[]; heading: React.ReactNode }) {
  const list = (items ?? []).filter((f) => f.question.trim());
  const [open, setOpen] = useState<number | null>(0);
  if (list.length === 0) return null;
  return (
    <section className="space-y-7">
      <Reveal>{heading}</Reveal>
      <div className="mx-auto max-w-3xl space-y-3">
        {list.map((f, i) => {
          const isOpen = open === i;
          return (
            <Reveal key={`${f.question}-${i}`} delay={(i % 5) * 60}>
              <div className={`overflow-hidden rounded-3xl border bg-[var(--surface)] transition ${isOpen ? "border-[var(--accent)] shadow-lg" : "border-[var(--line)]"}`}>
                <button
                  onClick={() => setOpen(isOpen ? null : i)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center gap-4 px-5 py-4 text-left"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-sm font-bold text-[var(--accent-ink)]">
                    {i + 1}
                  </span>
                  <span className="flex-1 font-semibold">{f.question}</span>
                  <IconPlus className={`h-5 w-5 shrink-0 text-[var(--accent-text)] transition-transform duration-300 ${isOpen ? "rotate-45" : ""}`} />
                </button>
                <div className={`grid transition-[grid-template-rows] duration-300 ${isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                  <div className="overflow-hidden">
                    <p className="px-5 pb-5 pl-[4.5rem] text-sm leading-relaxed text-[var(--muted)]">{f.answer}</p>
                  </div>
                </div>
              </div>
            </Reveal>
          );
        })}
      </div>
    </section>
  );
}

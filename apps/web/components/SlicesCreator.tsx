"use client";

// Produtos → "Fatias para vender no site": cria de uma vez um produto por
// sabor ("Fatia · Red velvet"), com foto do sabor, preço e estoque da
// FÁBRICA/RETIRADA. Esse estoque é separado do Festival ao vivo, que usa as
// quantidades do "Cardápio do dia". As fatias vão para o carrinho qualquer
// dia (Pagar e retirar), enquanto tiver estoque.

import { useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { Product } from "@/lib/types";
import type { StoreCategory, StoreFlavor, StoreSettings } from "@/lib/store";

const input = "rounded border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-sm";

export function SlicesCreator({
  orgPath,
  accessToken,
  flavors,
  products,
  saveStore,
  onCreated,
}: {
  orgPath: string;
  accessToken: string;
  flavors: StoreFlavor[];
  products: Product[];
  saveStore: (patch: (cur: StoreSettings) => Partial<StoreSettings>) => Promise<boolean>;
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState("");
  const [stock, setStock] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const existing = useMemo(
    () => new Set(products.map((p) => p.name.trim().toLowerCase())),
    [products]
  );
  const list = flavors.filter((f) => f.name.trim());
  const nameOf = (f: StoreFlavor) => `Fatia · ${f.name.trim()}`;
  const fresh = list.filter((f) => !existing.has(nameOf(f).toLowerCase()));

  async function create() {
    const value = Number(price.replace(",", "."));
    if (!(value > 0)) return setMsg("Coloque o preço da fatia.");
    const chosen = fresh.filter((f) => picked[f.name] ?? true);
    if (!chosen.length) return setMsg("Escolha pelo menos um sabor.");
    setBusy(true);
    setMsg(null);
    const ids: string[] = [];
    try {
      for (const f of chosen) {
        const raw = stock[f.name] ?? "";
        const created = await apiFetch<Product>(`${orgPath}/products`, {
          method: "POST",
          accessToken,
          body: JSON.stringify({
            name: nameOf(f),
            description: `Fatia de ${f.name.trim()}.`,
            manual_price: value,
            size: "1 fatia",
            photo_urls: f.photo_url ? [f.photo_url] : [],
            stock_quantity: raw === "" ? 0 : Math.max(0, Math.floor(Number(raw) || 0)),
            materials: [],
          }),
        });
        ids.push(created.id);
      }
      // Todas na categoria "Fatias" (cria se não existir).
      await saveStore((cur) => {
        const cats: StoreCategory[] = [...(cur.categories ?? [])];
        let cat = cats.find((c) => c.name.trim().toLowerCase() === "fatias");
        if (!cat) {
          cat = { id: `fatias-${Date.now().toString(36)}`, name: "Fatias", product_ids: [], cover_url: "" };
          cats.unshift(cat);
        }
        const idx = cats.indexOf(cat);
        cats[idx] = { ...cat, product_ids: [...new Set([...cat.product_ids, ...ids])] };
        return { categories: cats };
      });
      setMsg(`✓ ${ids.length} fatia(s) criada(s) na categoria “Fatias”.`);
      setStock({});
      onCreated();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : "Não deu para criar agora. As que já foram criadas ficaram salvas.");
      if (ids.length) onCreated();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-medium">🍰 Fatias para vender no site</h2>
          <p className="text-xs text-neutral-400">
            Cria uma fatia por sabor, com o estoque da <b>fábrica / retirada</b>. Vende qualquer dia pelo site enquanto tiver
            estoque. O festival continua com as quantidades do <b>Cardápio do dia</b> (separadas).
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="rounded-lg border border-amber-500/50 px-3 py-1.5 text-sm text-amber-200"
        >
          {open ? "Fechar" : "Criar fatias pelos sabores"}
        </button>
      </div>
      {open && (
        <div className="space-y-3">
          {fresh.length === 0 ? (
            <p className="text-sm text-neutral-400">
              Todos os sabores já têm fatia cadastrada. Para mudar estoque ou preço, use “Editar” em cada fatia.
            </p>
          ) : (
            <>
              <label className="flex items-center gap-2 text-sm">
                Preço da fatia R$
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  inputMode="decimal"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className={`${input} w-24`}
                />
              </label>
              <ul className="grid gap-1.5 sm:grid-cols-2">
                {fresh.map((f) => (
                  <li key={f.name} className="flex items-center gap-2 rounded border border-neutral-800 px-2 py-1.5 text-sm">
                    <input
                      type="checkbox"
                      checked={picked[f.name] ?? true}
                      onChange={(e) => setPicked((p) => ({ ...p, [f.name]: e.target.checked }))}
                    />
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    <input
                      type="number"
                      min={0}
                      placeholder="estoque"
                      value={stock[f.name] ?? ""}
                      onChange={(e) => setStock((s) => ({ ...s, [f.name]: e.target.value }))}
                      className={`${input} w-20`}
                      title="Fatias na fábrica / retirada (vazio = 0, esgotado)"
                    />
                  </li>
                ))}
              </ul>
              <p className="text-xs text-neutral-500">
                Estoque vazio = 0 (aparece esgotado até você colocar a quantidade em Editar). Cada venda pelo site desconta
                sozinha; cancelar devolve.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={create}
                className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {busy ? "Criando…" : `Criar ${fresh.filter((f) => picked[f.name] ?? true).length} fatia(s)`}
              </button>
            </>
          )}
          {msg && <p className="text-sm text-amber-100">{msg}</p>}
        </div>
      )}
    </section>
  );
}

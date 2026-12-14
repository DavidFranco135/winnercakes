"use client";

// Cupons de desconto (Minha Loja): a cliente digita o código no "Pagar e
// retirar" e o desconto entra no total. O servidor confere validade, valor
// mínimo, limite de usos e "uma vez por cliente" (pelo WhatsApp). Cancelar o
// pedido devolve o uso do cupom.

import { useState } from "react";
import type { StoreCoupon } from "@/lib/store";

const input = "w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-sm";

const blank = (): StoreCoupon => ({
  code: "",
  kind: "percent",
  value: 10,
  min_total: 0,
  start: "",
  end: "",
  max_uses: 0,
  once_per_customer: true,
  active: true,
  note: "",
});

function br(iso: string) {
  return iso ? iso.split("-").reverse().join("/") : "";
}

function todaySP() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}

export function couponSummary(c: StoreCoupon): string {
  const off = c.kind === "percent" ? `${c.value}% OFF` : `R$ ${c.value.toFixed(2).replace(".", ",")} OFF`;
  const parts = [off];
  if (c.min_total) parts.push(`acima de R$ ${c.min_total.toFixed(2).replace(".", ",")}`);
  if (c.start && c.end) parts.push(`de ${br(c.start)} a ${br(c.end)}`);
  else if (c.end) parts.push(`até ${br(c.end)}`);
  else if (c.start) parts.push(`a partir de ${br(c.start)}`);
  if (c.max_uses) parts.push(`${c.max_uses} usos no total`);
  if (c.once_per_customer) parts.push("1 por cliente");
  return parts.join(" · ");
}

export function CouponsEditor({
  coupons,
  onChange,
  uses,
  checkoutOn,
}: {
  coupons: StoreCoupon[];
  onChange: (next: StoreCoupon[]) => void;
  uses: Record<string, number>;
  checkoutOn: boolean;
}) {
  const [editing, setEditing] = useState<number | null>(null);
  const today = todaySP();

  function set(i: number, patch: Partial<StoreCoupon>) {
    onChange(coupons.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  }

  const dupes = new Set(coupons.map((c) => c.code).filter((code, i, all) => code && all.indexOf(code) !== i));

  return (
    <div className="space-y-3">
      {!checkoutOn && (
        <p className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">
          Os cupons valem no “Pagar e retirar”. Ligue essa opção no quadro acima para o campo “Tem cupom?” aparecer no site.
        </p>
      )}
      {coupons.length === 0 && <p className="text-sm text-neutral-500">Nenhum cupom ainda.</p>}
      <ul className="space-y-2">
        {coupons.map((c, i) => {
          const expired = c.end && c.end < today;
          const soldOut = c.max_uses > 0 && (uses[c.code] ?? 0) >= c.max_uses;
          const state = !c.active ? "Pausado" : expired ? "Vencido" : soldOut ? "Esgotado" : c.start && c.start > today ? "Agendado" : "Valendo";
          const tone =
            state === "Valendo" ? "bg-emerald-950 text-emerald-300" : state === "Agendado" ? "bg-sky-950 text-sky-300" : "bg-neutral-800 text-neutral-400";
          return (
            <li key={i} className="rounded-lg border border-neutral-800 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-base font-bold tracking-wide">{c.code || "(sem código)"}</span>
                <span className={`rounded px-2 py-0.5 text-xs ${tone}`}>{state}</span>
                {dupes.has(c.code) && <span className="text-xs text-red-400">código repetido</span>}
                <span className="text-xs text-neutral-500">
                  {uses[c.code] ?? 0} uso(s){c.max_uses ? ` de ${c.max_uses}` : ""}
                </span>
                <span className="ml-auto flex gap-2">
                  <button type="button" onClick={() => setEditing(editing === i ? null : i)} className="text-xs text-blue-300">
                    {editing === i ? "Fechar" : "Editar"}
                  </button>
                  <button
                    type="button"
                    onClick={() => set(i, { active: !c.active })}
                    className="text-xs text-neutral-300"
                  >
                    {c.active ? "Pausar" : "Ativar"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Apagar o cupom ${c.code || ""}?`)) {
                        onChange(coupons.filter((_, j) => j !== i));
                        setEditing(null);
                      }
                    }}
                    className="text-xs text-red-400"
                  >
                    Apagar
                  </button>
                </span>
              </div>
              <p className="mt-1 text-xs text-neutral-400">
                {couponSummary(c)}
                {c.note ? ` — ${c.note}` : ""}
              </p>

              {editing === i && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="block text-xs text-neutral-500">Código (o que a cliente digita)</span>
                    <input
                      className={`${input} font-mono uppercase`}
                      value={c.code}
                      maxLength={20}
                      placeholder="NATAL10"
                      onChange={(e) => set(i, { code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, "") })}
                    />
                  </label>
                  <div className="space-y-1">
                    <span className="block text-xs text-neutral-500">Desconto</span>
                    <div className="flex gap-2">
                      <select
                        className={`${input} w-auto`}
                        value={c.kind}
                        onChange={(e) => set(i, { kind: e.target.value as StoreCoupon["kind"] })}
                      >
                        <option value="percent">% OFF</option>
                        <option value="fixed">R$ OFF</option>
                      </select>
                      <input
                        type="number"
                        min={0}
                        max={c.kind === "percent" ? 90 : 10000}
                        step={c.kind === "percent" ? 1 : 0.5}
                        inputMode="decimal"
                        className={input}
                        value={c.value || ""}
                        onChange={(e) => set(i, { value: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </div>
                  </div>
                  <label className="space-y-1">
                    <span className="block text-xs text-neutral-500">Vale a partir de (vazio = já)</span>
                    <input type="date" className={input} value={c.start} onChange={(e) => set(i, { start: e.target.value })} />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-xs text-neutral-500">Vale até (vazio = sem fim)</span>
                    <input type="date" className={input} value={c.end} onChange={(e) => set(i, { end: e.target.value })} />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-xs text-neutral-500">Pedido mínimo em R$ (0 = qualquer valor)</span>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      inputMode="decimal"
                      className={input}
                      value={c.min_total || ""}
                      onChange={(e) => set(i, { min_total: Math.max(0, Number(e.target.value) || 0) })}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-xs text-neutral-500">Limite de usos no total (0 = sem limite)</span>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      className={input}
                      value={c.max_uses || ""}
                      onChange={(e) => set(i, { max_uses: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                    />
                  </label>
                  <label className="flex items-center gap-2 text-sm sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={c.once_per_customer}
                      onChange={(e) => set(i, { once_per_customer: e.target.checked })}
                    />
                    Cada cliente usa só uma vez (conferido pelo WhatsApp)
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="block text-xs text-neutral-500">Anotação (só você vê)</span>
                    <input
                      className={input}
                      maxLength={80}
                      value={c.note}
                      placeholder="ex.: divulgado no Instagram"
                      onChange={(e) => set(i, { note: e.target.value })}
                    />
                  </label>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={() => {
          onChange([...coupons, blank()]);
          setEditing(coupons.length);
        }}
        className="rounded-lg border border-blue-500/60 px-3 py-2 text-sm text-blue-300 hover:bg-blue-500/10"
      >
        + Novo cupom
      </button>
      <p className="text-xs text-neutral-500">
        A cliente digita o código em “🏷️ Tem cupom de desconto?” no Pagar e retirar. Os códigos não aparecem no site —
        divulgue nas redes ou em Mensagens. Se o pedido for cancelado (ou o Pix não for pago), o uso do cupom volta. Não esqueça
        de clicar em <b>Salvar</b>.
      </p>
    </div>
  );
}

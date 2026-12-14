"use client";

// Minha Loja → Entrega por bairro: bairros com taxa, dias e faixas de horário,
// frete grátis, e os entregadores (cada um com o link dele, sem login).

import { useState } from "react";
import { WEEKDAY_SHORT, type Courier, type DeliverySlot, type DeliveryZone, type StoreSettings } from "@/lib/store";

const input = "w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-sm";
const SUGGESTED = ["Mutondo", "Nova Cidade", "Alcântara", "Centro (São Gonçalo)", "Zé Garoto", "Icaraí", "Centro (Niterói)"];

function rid(n = 24) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
}

function money(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function courierLink(c: Courier, slug: string) {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/entregador?s=${encodeURIComponent(slug)}&k=${c.key}`;
}

export function DeliveryEditor({
  settings,
  update,
  slug,
}: {
  settings: StoreSettings;
  update: (patch: Partial<StoreSettings>) => void;
  slug: string;
}) {
  const zones: DeliveryZone[] = settings.delivery_zones ?? [];
  const slots: DeliverySlot[] = (settings.delivery_slots ?? []).map((x) =>
    typeof x === "string" ? { label: x, capacity: 0 } : x
  );
  const weekdays = settings.delivery_weekdays ?? [2, 3, 4, 5, 6];
  const couriers: Courier[] = settings.couriers ?? [];
  const [newZone, setNewZone] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  const setZones = (z: DeliveryZone[]) => update({ delivery_zones: z });
  const setSlots = (s: DeliverySlot[]) => update({ delivery_slots: s });
  const setCouriers = (c: Courier[]) => update({ couriers: c });

  function addZone(name: string) {
    const n = name.trim();
    if (n.length < 2 || zones.some((z) => z.name.toLowerCase() === n.toLowerCase())) return;
    setZones([...zones, { name: n, fee: 0, active: true }]);
    setNewZone("");
  }

  async function copy(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      window.prompt("Copie o link:", text);
    }
  }

  const noFee = zones.some((z) => z.active && !z.fee);

  return (
    <div className="space-y-5">
      <label className="flex items-center gap-3 text-sm">
        <input
          type="checkbox"
          checked={Boolean(settings.delivery_enabled)}
          onChange={(e) => update({ delivery_enabled: e.target.checked })}
          className="h-4 w-4"
        />
        <span className="font-medium">Ligar a entrega no site</span>
        <span className="text-xs text-neutral-500">(desligada: o site continua só com retirada)</span>
      </label>
      {settings.delivery_enabled && !settings.checkout_enabled && (
        <p className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">
          A entrega usa o “Pagar e retirar”: ligue-o no quadro “Pagamento e retirada pelo site”.
        </p>
      )}

      {/* Bairros */}
      <section className="space-y-2">
        <p className="text-sm font-medium">Bairros atendidos e taxa de entrega</p>
        {zones.length === 0 && <p className="text-xs text-neutral-500">Nenhum bairro ainda. Adicione abaixo.</p>}
        <ul className="space-y-1.5">
          {zones.map((z, i) => (
            <li key={i} className="grid grid-cols-[1fr_7rem_auto_auto] items-center gap-2">
              <input
                className={input}
                value={z.name}
                maxLength={60}
                onChange={(e) => setZones(zones.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
              />
              <label className="flex items-center gap-1 text-xs text-neutral-500">
                R$
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  inputMode="decimal"
                  className={input}
                  value={z.fee || ""}
                  placeholder="0"
                  onChange={(e) =>
                    setZones(zones.map((x, j) => (j === i ? { ...x, fee: Math.max(0, Number(e.target.value) || 0) } : x)))
                  }
                />
              </label>
              <label className="flex items-center gap-1 text-xs text-neutral-400">
                <input
                  type="checkbox"
                  checked={z.active}
                  onChange={(e) => setZones(zones.map((x, j) => (j === i ? { ...x, active: e.target.checked } : x)))}
                />
                atende
              </label>
              <button type="button" onClick={() => setZones(zones.filter((_, j) => j !== i))} className="px-1 text-xs text-red-400">
                ✕
              </button>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <input
            className={input}
            value={newZone}
            maxLength={60}
            placeholder="Nome do bairro"
            onChange={(e) => setNewZone(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addZone(newZone);
              }
            }}
          />
          <button type="button" onClick={() => addZone(newZone)} className="shrink-0 rounded border border-blue-500/60 px-3 text-sm text-blue-300">
            + Bairro
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {SUGGESTED.filter((n) => !zones.some((z) => z.name.toLowerCase() === n.toLowerCase())).map((n) => (
            <button key={n} type="button" onClick={() => addZone(n)} className="rounded-full border border-neutral-700 px-2.5 py-1 text-xs text-neutral-400 hover:border-neutral-500">
              + {n}
            </button>
          ))}
        </div>
        {noFee && <p className="text-xs text-amber-300">Bairro com taxa vazia sai com entrega grátis.</p>}
      </section>

      {/* Dias, horários, grátis */}
      <section className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <p className="text-sm font-medium">Dias de entrega</p>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAY_SHORT.map((d, i) => {
              const on = weekdays.includes(i);
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => update({ delivery_weekdays: on ? weekdays.filter((x) => x !== i) : [...weekdays, i].sort() })}
                  className={`rounded-lg border px-2.5 py-1.5 text-sm ${on ? "border-blue-500 bg-blue-600/15 text-white" : "border-neutral-700 text-neutral-500"}`}
                >
                  {d}
                </button>
              );
            })}
          </div>
          <label className="block space-y-1 pt-2">
            <span className="block text-xs text-neutral-500">Entrega grátis acima de R$ (0 = nunca)</span>
            <input
              type="number"
              min={0}
              step={1}
              className={input}
              value={settings.delivery_free_above || ""}
              onChange={(e) => update({ delivery_free_above: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
          <label className="block space-y-1">
            <span className="block text-xs text-neutral-500">A mais quando o pedido só vai de carro (R$)</span>
            <input
              type="number"
              min={0}
              step={1}
              className={input}
              value={settings.delivery_car_extra || ""}
              onChange={(e) => update({ delivery_car_extra: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">Horários de entrega</p>
          {slots.map((s, i) => (
            <div key={i} className="grid grid-cols-[1fr_6.5rem_auto] items-center gap-2">
              <input
                className={input}
                value={s.label}
                maxLength={40}
                placeholder="14h às 18h"
                onChange={(e) => setSlots(slots.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
              />
              <input
                type="number"
                min={0}
                className={input}
                title="Quantas entregas cabem nessa faixa por dia (vazio = sem limite)"
                placeholder="sem limite"
                value={s.capacity || ""}
                onChange={(e) =>
                  setSlots(slots.map((x, j) => (j === i ? { ...x, capacity: Math.max(0, Math.floor(Number(e.target.value) || 0)) } : x)))
                }
              />
              <button type="button" onClick={() => setSlots(slots.filter((_, j) => j !== i))} className="px-1 text-xs text-red-400">
                ✕
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setSlots([...slots, { label: "", capacity: 0 }])}
            className="rounded border border-blue-500/60 px-3 py-1 text-sm text-blue-300"
          >
            + Horário
          </button>
          <p className="text-xs text-neutral-500">O número ao lado é o limite de entregas por dia naquela faixa.</p>
        </div>
      </section>

      {/* Entregadores */}
      <section className="space-y-2">
        <p className="text-sm font-medium">Entregadores</p>
        <p className="text-xs text-neutral-500">
          Cada entregador recebe um link só dele (sem senha): abre as entregas, o mapa, quanto cobrar e os botões “Saí para entrega” e
          “Entreguei”. Você manda os pedidos para ele em Pedidos ao vivo. Se um link vazar, use “Trocar link”.
        </p>
        {couriers.map((c, i) => {
          const set = (patch: Partial<Courier>) => setCouriers(couriers.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          const link = courierLink(c, slug);
          const d = c.phone.replace(/\D/g, "");
          const waLink = d.length >= 10
            ? `https://wa.me/${d.startsWith("55") && d.length >= 12 ? d : `55${d}`}?text=${encodeURIComponent(`Oi, ${c.name.split(" ")[0]}! Este é o seu link de entregas da ${settings.display_name || "Winner Cakes"} (guarde e não passe para ninguém): ${link}`)}`
            : null;
          return (
            <div key={c.id} className={`space-y-2 rounded-lg border p-3 ${c.active ? "border-neutral-800" : "border-neutral-900 opacity-60"}`}>
              <div className="grid gap-2 sm:grid-cols-3">
                <input className={input} value={c.name} maxLength={60} placeholder="Nome" onChange={(e) => set({ name: e.target.value })} />
                <input className={input} value={c.phone} maxLength={20} placeholder="WhatsApp" inputMode="tel" onChange={(e) => set({ phone: e.target.value })} />
                <select className={input} value={c.vehicle} onChange={(e) => set({ vehicle: e.target.value as Courier["vehicle"] })}>
                  <option value="moto">🛵 Moto</option>
                  <option value="carro">🚗 Carro</option>
                  <option value="bike">🚲 Bike</option>
                </select>
                <input className={input} value={c.pix} maxLength={120} placeholder="Chave Pix (para pagar ele)" onChange={(e) => set({ pix: e.target.value })} />
                <label className="flex items-center gap-1 text-xs text-neutral-500 sm:col-span-2">
                  Recebe por entrega R$
                  <input
                    type="number"
                    min={0}
                    step={0.5}
                    className={`${input} w-24`}
                    value={c.pay_per_delivery || ""}
                    placeholder="taxa"
                    onChange={(e) => set({ pay_per_delivery: Math.max(0, Number(e.target.value) || 0) })}
                  />
                  <span>(vazio = a taxa do bairro)</span>
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <button type="button" onClick={() => copy(link, c.id)} className="text-blue-300">
                  {copied === c.id ? "✓ Link copiado" : "🔗 Copiar link dele"}
                </button>
                {waLink && (
                  <a href={waLink} target="_blank" rel="noopener noreferrer" className="text-[#5ee08f]">
                    Mandar o link no WhatsApp
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => window.confirm("Trocar o link? O link antigo para de funcionar (salve depois).") && set({ key: rid() })}
                  className="text-neutral-400"
                >
                  Trocar link
                </button>
                <button type="button" onClick={() => set({ active: !c.active })} className="text-neutral-300">
                  {c.active ? "Desativar" : "Ativar"}
                </button>
                <button
                  type="button"
                  onClick={() => window.confirm(`Remover ${c.name || "o entregador"}?`) && setCouriers(couriers.filter((_, j) => j !== i))}
                  className="text-red-400"
                >
                  Remover
                </button>
              </div>
            </div>
          );
        })}
        <button
          type="button"
          onClick={() =>
            setCouriers([
              ...couriers,
              { id: rid(10), key: rid(), name: "", phone: "", vehicle: "moto", pix: "", pay_per_delivery: 0, active: true },
            ])
          }
          className="rounded-lg border border-blue-500/60 px-3 py-2 text-sm text-blue-300 hover:bg-blue-500/10"
        >
          + Entregador
        </button>
        <p className="text-xs text-neutral-500">
          O link novo só funciona depois de clicar em <b>Salvar alterações</b>. Para produtos que só vão de carro ou só retirada
          (bolo de andar, por exemplo), ajuste em Produtos → Editar.
          {zones.length > 0 && ` Taxas: ${zones.filter((z) => z.active).map((z) => `${z.name} ${z.fee ? money(z.fee) : "grátis"}`).join(" · ")}.`}
        </p>
      </section>
    </div>
  );
}

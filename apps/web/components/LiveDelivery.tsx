"use client";

// Pedidos ao vivo → pedidos de entrega: mandar para um entregador (abre o
// WhatsApp dele com tudo), ou chamar um app de entrega; e o acerto do dia.

import { useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { brDate, type CourierReportRow, type LiveSiteOrder } from "@/lib/checkout";
import type { Courier } from "@/lib/store";
import { courierLink } from "@/components/DeliveryEditor";

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const APPS: { name: string; url: string }[] = [
  { name: "Uber (Flash/Direct)", url: "https://m.uber.com/" },
  { name: "99 Entrega", url: "https://99app.com/" },
  { name: "Lalamove", url: "https://web.lalamove.com/" },
  { name: "iFood Envios", url: "https://www.ifood.com.br/" },
];

function wa(phone: string) {
  const d = phone.replace(/\D/g, "");
  if (d.length < 10) return null;
  return d.startsWith("55") && d.length >= 12 ? d : `55${d}`;
}

function maps(o: LiveSiteOrder) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${(o.address ?? "").split(" · Ref.:")[0]}, ${o.zone ?? ""}, RJ`)}`;
}

function summary(o: LiveSiteOrder) {
  return [
    `Pedido ${o.code} — ${o.name} (${o.phone})`,
    `Endereço: ${o.address} — ${o.zone}`,
    `Mapa: ${maps(o)}`,
    `Quando: ${brDate(o.pickup_date)}${o.pickup_hours ? ` · ${o.pickup_hours}` : ""}`,
    `Itens: ${o.lines.map((l) => `${l.qty}× ${l.name}`).join(", ")}`,
    o.paid ? "Já está pago." : `COBRAR na entrega: ${brl(o.total)}`,
  ].join("\n");
}

export function DeliveryInfo({ o }: { o: LiveSiteOrder }) {
  return (
    <p className="mt-2 rounded-lg border border-sky-500/30 bg-sky-500/5 p-2 text-sm text-sky-100">
      🛵 <b>Entrega</b> · {o.zone} · {o.address}{" "}
      <a href={maps(o)} target="_blank" rel="noopener noreferrer" className="text-xs text-sky-300 underline">
        mapa
      </a>
      <span className="block text-xs text-sky-300/80">
        Taxa {o.delivery_fee ? brl(o.delivery_fee) : "grátis"}
        {o.courier_status === "saiu" ? " · 🛵 saiu para entrega" : o.courier_status === "assigned" ? " · com o entregador" : ""}
      </span>
    </p>
  );
}

export function DeliveryActions({
  o,
  couriers,
  orgPath,
  accessToken,
  slug,
  onChanged,
}: {
  o: LiveSiteOrder;
  couriers: Courier[];
  orgPath: string;
  accessToken: string;
  slug: string;
  onChanged: () => void;
}) {
  const [pick, setPick] = useState(o.courier_id ?? "");
  const [appOpen, setAppOpen] = useState(false);
  const [appName, setAppName] = useState(o.app_name || APPS[0].name);
  const [tracking, setTracking] = useState(o.tracking_url ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const active = couriers.filter((c) => c.active);
  const current = couriers.find((c) => c.id === o.courier_id);

  async function assign(courierId: string, extra: { tracking_url?: string; app_name?: string } = {}) {
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(`${orgPath}/checkout/${o.order_id}/courier`, {
        method: "POST",
        accessToken,
        body: JSON.stringify({ courier_id: courierId, ...extra }),
      });
      onChanged();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : "Não deu para salvar. Tente de novo.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(summary(o));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copie:", summary(o));
    }
  }

  const courierWa = (c: Courier) => {
    const n = wa(c.phone);
    if (!n) return null;
    const text = `Oi, ${c.name.split(" ")[0]}! Entrega nova 🛵\n\n${summary(o)}\n\nSuas entregas: ${courierLink(c, slug)}`;
    return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
  };

  if (o.stage === "retirado") return null;

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-neutral-800 p-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-neutral-400">Entregador:</span>
        <select
          value={pick}
          disabled={busy}
          onChange={(e) => {
            const v = e.target.value;
            setPick(v);
            if (v === "app") setAppOpen(true);
            else {
              setAppOpen(false);
              assign(v);
            }
          }}
          className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-sm"
        >
          <option value="">— escolher —</option>
          {active.map((c) => (
            <option key={c.id} value={c.id}>
              {c.vehicle === "carro" ? "🚗" : c.vehicle === "bike" ? "🚲" : "🛵"} {c.name}
            </option>
          ))}
          <option value="app">📱 App de entrega (Uber, 99, Lalamove…)</option>
        </select>
        {current && courierWa(current) && (
          <a href={courierWa(current)!} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-[#25d366] px-3 py-1.5 text-xs font-semibold text-white">
            Mandar para {current.name.split(" ")[0]} no WhatsApp
          </a>
        )}
        {o.courier_id === "app" && (
          <span className="text-xs text-neutral-400">
            📱 {o.app_name || "App"} {o.tracking_url ? "· com rastreio" : ""}
          </span>
        )}
        <button type="button" onClick={copy} className="text-xs text-neutral-400 underline">
          {copied ? "✓ copiado" : "📋 copiar endereço e pedido"}
        </button>
      </div>
      {active.length === 0 && pick !== "app" && (
        <p className="text-xs text-neutral-500">Cadastre entregadores em Minha Loja → Entrega por bairro, ou use um app.</p>
      )}
      {(appOpen || pick === "app") && (
        <div className="space-y-2 rounded border border-neutral-800 bg-neutral-900/50 p-2">
          <p className="text-xs text-neutral-400">
            1) Copie o endereço e o pedido · 2) Peça a entrega no app (no seu celular) · 3) Se o app der um link de
            acompanhamento, cole aqui: a cliente vê no pedido dela.
          </p>
          <div className="flex flex-wrap gap-2">
            {APPS.map((a) => (
              <a
                key={a.name}
                href={a.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  setAppName(a.name);
                  copy();
                }}
                className={`rounded-full border px-3 py-1 text-xs ${appName === a.name ? "border-sky-500 text-sky-200" : "border-neutral-700 text-neutral-300"}`}
              >
                Abrir {a.name}
              </a>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              value={tracking}
              onChange={(e) => setTracking(e.target.value)}
              placeholder="Link de acompanhamento (opcional) https://…"
              className="w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => assign("app", { app_name: appName, tracking_url: tracking.trim() })}
              className="shrink-0 rounded border border-sky-500/60 px-3 text-xs text-sky-200"
            >
              Salvar
            </button>
          </div>
        </div>
      )}
      {msg && <p className="text-xs text-red-300">{msg}</p>}
    </div>
  );
}

function isoSP(offset = 0) {
  return new Date(Date.now() + offset * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}

export function CourierSettlement({ orgPath, accessToken }: { orgPath: string; accessToken: string }) {
  const [start, setStart] = useState(isoSP(0));
  const [end, setEnd] = useState(isoSP(0));
  const [rows, setRows] = useState<CourierReportRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setError(null);
    try {
      setRows(
        await apiFetch<CourierReportRow[]>(
          `${orgPath}/checkout/couriers/report?start=${start}&end=${end}`,
          { accessToken }
        )
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não deu para carregar.");
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-950/50 p-4">
      <p className="font-semibold">🛵 Acerto dos entregadores</p>
      <div className="flex flex-wrap items-end gap-2 text-sm">
        <label className="space-y-1">
          <span className="block text-xs text-neutral-500">De</span>
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1" />
        </label>
        <label className="space-y-1">
          <span className="block text-xs text-neutral-500">Até</span>
          <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1" />
        </label>
        <button type="button" onClick={() => { setStart(isoSP(-6)); setEnd(isoSP(0)); }} className="rounded border border-neutral-700 px-2 py-1 text-xs">
          Últimos 7 dias
        </button>
        <button type="button" onClick={load} className="rounded border border-blue-500/60 px-3 py-1 text-sm text-blue-300">
          Ver acerto
        </button>
      </div>
      {error && <p className="text-sm text-red-300">{error}</p>}
      {rows && rows.length === 0 && <p className="text-sm text-neutral-500">Nenhuma entrega feita por entregador nessas datas.</p>}
      {rows && rows.length > 0 && (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-neutral-500">
            <tr>
              <th className="py-1">Entregador</th>
              <th>Entregas</th>
              <th>Pagar a ele</th>
              <th>Cobrou das clientes</th>
              <th>Saldo</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const balance = Math.round((r.collected - r.to_pay) * 100) / 100;
              return (
                <tr key={r.courier_id} className="border-t border-neutral-800 align-top">
                  <td className="py-1.5">
                    {r.name}
                    {r.pix && <span className="block text-xs text-neutral-500">Pix: {r.pix}</span>}
                    <span className="block text-xs text-neutral-600">{r.orders.join(", ")}</span>
                  </td>
                  <td>{r.deliveries}</td>
                  <td>{brl(r.to_pay)}</td>
                  <td>{brl(r.collected)}</td>
                  <td className={balance > 0 ? "text-amber-300" : balance < 0 ? "text-emerald-300" : ""}>
                    {balance > 0 ? `ele devolve ${brl(balance)}` : balance < 0 ? `pagar ${brl(-balance)}` : "zerado"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="text-xs text-neutral-500">
        “Cobrou das clientes” é o dinheiro dos pedidos “pagar na entrega” que ficou com ele. O saldo já desconta o que ele
        tem a receber.
      </p>
    </div>
  );
}

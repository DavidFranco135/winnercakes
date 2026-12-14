"use client";

// Página do entregador (link que a loja manda no WhatsApp, sem login): as
// entregas dele, com endereço, mapa, ligar/WhatsApp da cliente, quanto cobrar
// e os botões "Saí para entrega" e "Entreguei" (a cliente vê na hora).

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { apiFetch, ApiError } from "@/lib/api-client";
import { brDate, type CourierRoute, type CourierStop } from "@/lib/checkout";

const RED = "#d73333";
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function place(stop: CourierStop) {
  // Só rua, número e bairro: complemento e referência confundem a busca do mapa.
  return `${stop.address.split(" · ")[0]}, ${stop.zone}, RJ`;
}

function mapsUrl(stop: CourierStop) {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place(stop))}&travelmode=driving`;
}

function wazeUrl(stop: CourierStop) {
  return `https://waze.com/ul?q=${encodeURIComponent(place(stop))}&navigate=yes`;
}

// Rota com várias paradas. No celular o Google Maps aceita só 3 paradas no meio
// do caminho, então a rota vai em trechos de até 4 entregas; cada trecho
// começa na última entrega do anterior.
const PER_LEG = 4;

function routeLegs(origin: string, stops: CourierStop[]) {
  const legs: { from: number; to: number; url: string }[] = [];
  let start = origin;
  for (let i = 0; i < stops.length; i += PER_LEG) {
    const chunk = stops.slice(i, i + PER_LEG).map(place);
    const destination = chunk[chunk.length - 1];
    const waypoints = chunk.slice(0, -1);
    const url =
      `https://www.google.com/maps/dir/?api=1&travelmode=driving` +
      (start ? `&origin=${encodeURIComponent(start)}` : "") +
      `&destination=${encodeURIComponent(destination)}` +
      (waypoints.length ? `&waypoints=${encodeURIComponent(waypoints.join("|"))}` : "");
    legs.push({ from: i + 1, to: i + chunk.length, url });
    start = destination;
  }
  return legs;
}

function wa(phone: string) {
  const d = phone.replace(/\D/g, "");
  return `https://wa.me/${d.startsWith("55") && d.length >= 12 ? d : `55${d}`}`;
}

function Entregador() {
  const params = useSearchParams();
  const slug = params.get("s") ?? "winner-cakes";
  const key = params.get("k") ?? "";
  const [route, setRoute] = useState<CourierRoute | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const base = `/api/v1/public/stores/${encodeURIComponent(slug)}/courier/${encodeURIComponent(key)}`;

  const load = useCallback(async () => {
    if (!key) return;
    try {
      setRoute(await apiFetch<CourierRoute>(base));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sem conexão. Tentando de novo…");
    }
  }, [base, key]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let alive = true;
    const tick = async () => {
      await load();
      if (alive) timer = setTimeout(tick, 45000);
    };
    tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [load]);

  async function act(stop: CourierStop, action: "saiu" | "entregue") {
    if (action === "entregue") {
      const msg = stop.to_collect
        ? `Confirmar que entregou o ${stop.code} e RECEBEU ${brl(stop.to_collect)} da cliente?`
        : `Confirmar que entregou o ${stop.code}?`;
      if (!window.confirm(msg)) return;
    }
    setBusy(stop.order_id);
    try {
      setRoute(await apiFetch<CourierRoute>(`${base}/${stop.order_id}/${action}`, { method: "POST" }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sem conexão. Tente de novo.");
    } finally {
      setBusy(null);
    }
  }

  if (!key) return <p className="p-10 text-center">Link incompleto. Peça o link de novo para a loja.</p>;

  const open = route?.stops.filter((s) => s.status !== "entregue") ?? [];
  // A rota do dia: entregas de hoje (e atrasadas), na ordem dos horários.
  const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const todays = open.filter((s) => s.date <= todayIso);
  const routeStops = todays.length ? todays : open;
  const origin = route?.pickup_address ? `${route.pickup_address}, RJ` : "";
  const legs = routeStops.length > 1 ? routeLegs(origin, routeStops) : [];
  const done = route?.stops.filter((s) => s.status === "entregue") ?? [];
  const collected = done.reduce((t, s) => t + s.to_collect, 0);

  return (
    <main className="min-h-dvh bg-[#fff1dc] pb-10 text-[#3b1a10]">
      <header className="px-5 pb-5 pt-6 text-white" style={{ background: RED }}>
        <p className="text-xs uppercase tracking-[0.2em] opacity-80">{route?.shop ?? "Entregas"}</p>
        <h1 className="text-2xl font-bold">Olá{route ? `, ${route.name}` : ""}! 🛵</h1>
        <p className="text-sm opacity-90">
          {route ? `${open.length} entrega(s) para fazer${done.length ? ` · ${done.length} feita(s) hoje` : ""}` : "Carregando…"}
        </p>
        {route?.pickup_address && <p className="mt-1 text-xs opacity-80">Retirar os pedidos em: {route.pickup_address}</p>}
      </header>

      <div className="mx-auto max-w-md space-y-3 px-4 pt-4">
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {legs.length > 0 && (
          <section className="space-y-2 rounded-2xl bg-white p-4 shadow">
            <p className="font-semibold">🧭 Rota com todas as entregas{todays.length ? " de hoje" : ""}</p>
            <p className="text-xs text-[#7a5146]">
              Saindo da loja, na ordem dos horários.
              {legs.length > 1 ? " São muitas paradas: a rota vem em trechos — termine um e abra o próximo." : ""}
            </p>
            <div className="grid gap-2">
              {legs.map((l, i) => (
                <a
                  key={i}
                  href={l.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block rounded-full py-3 text-center text-sm font-semibold text-white"
                  style={{ background: RED }}
                >
                  {legs.length > 1 ? `Trecho ${i + 1}: entregas ${l.from} a ${l.to}` : `Abrir rota (${routeStops.length} entregas)`}
                </a>
              ))}
            </div>
          </section>
        )}
        {route && open.length === 0 && (
          <p className="rounded-2xl bg-white p-6 text-center text-sm shadow">Nenhuma entrega com você agora. 🙌</p>
        )}
        {open.map((s) => (
          <article key={s.order_id} className="space-y-3 rounded-2xl bg-white p-4 shadow">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-lg font-bold">
                  {s.code} · {s.name.split(" ")[0]}
                </p>
                <p className="text-xs text-[#7a5146]">
                  {brDate(s.date)}
                  {s.slot ? ` · ${s.slot}` : ""}
                </p>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-semibold ${s.status === "saiu" ? "bg-sky-100 text-sky-800" : "bg-amber-100 text-amber-800"}`}
              >
                {s.status === "saiu" ? "A caminho" : "Para sair"}
              </span>
            </div>
            <p className="text-[15px] font-medium">
              📍 {s.address}
              <span className="block text-sm text-[#7a5146]">{s.zone}</span>
            </p>
            <ul className="rounded-xl bg-[#fff7ec] p-3 text-sm">
              {s.lines.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
              {s.notes && <li className="pt-1 text-xs text-[#7a5146]">Obs.: {s.notes}</li>}
            </ul>
            <p className={`rounded-xl p-3 text-center text-sm font-bold ${s.to_collect ? "bg-amber-100 text-amber-900" : "bg-emerald-50 text-emerald-800"}`}>
              {s.to_collect ? `💵 Cobrar ${brl(s.to_collect)} na entrega` : "✓ Já está pago — não cobrar"}
            </p>
            <div className="grid grid-cols-4 gap-2 text-center text-sm font-semibold">
              <a href={mapsUrl(s)} target="_blank" rel="noopener noreferrer" className="rounded-xl border border-[#f1d9c4] py-2.5">
                🗺️ Maps
              </a>
              <a href={wazeUrl(s)} target="_blank" rel="noopener noreferrer" className="rounded-xl border border-[#f1d9c4] py-2.5">
                🚙 Waze
              </a>
              <a href={wa(s.phone)} target="_blank" rel="noopener noreferrer" className="rounded-xl border border-[#f1d9c4] py-2.5">
                💬 Cliente
              </a>
              <a href={`tel:${s.phone.replace(/\D/g, "")}`} className="rounded-xl border border-[#f1d9c4] py-2.5">
                📞 Ligar
              </a>
            </div>
            {s.status !== "saiu" ? (
              <button
                disabled={busy === s.order_id}
                onClick={() => act(s, "saiu")}
                className="w-full rounded-full py-3.5 font-semibold text-white disabled:opacity-50"
                style={{ background: RED }}
              >
                🛵 Saí para entrega
              </button>
            ) : (
              <button
                disabled={busy === s.order_id}
                onClick={() => act(s, "entregue")}
                className="w-full rounded-full bg-emerald-600 py-3.5 font-semibold text-white disabled:opacity-50"
              >
                ✓ Entreguei
              </button>
            )}
          </article>
        ))}

        {done.length > 0 && (
          <section className="space-y-2 rounded-2xl bg-white/70 p-4 text-sm">
            <p className="font-semibold">Feitas hoje</p>
            {done.map((s) => (
              <p key={s.order_id} className="flex justify-between">
                <span>
                  ✓ {s.code} · {s.zone}
                </span>
                {s.to_collect ? <span>recebeu {brl(s.to_collect)}</span> : null}
              </p>
            ))}
            {collected > 0 && (
              <p className="border-t border-[#f1d9c4] pt-2 font-semibold">Dinheiro das clientes com você: {brl(collected)}</p>
            )}
          </section>
        )}
        <p className="pt-2 text-center text-xs text-[#7a5146]">Esta página atualiza sozinha. Não passe este link para ninguém.</p>
      </div>
    </main>
  );
}

export default function EntregadorPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-[#fff1dc]" />}>
      <Entregador />
    </Suspense>
  );
}

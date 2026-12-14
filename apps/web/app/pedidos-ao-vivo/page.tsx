"use client";

// Pedidos ao vivo: os pedidos feitos pelo site ("Pagar e retirar") aparecem
// aqui sozinhos, com som de aviso. A dona vai passando cada um de etapa
// (Recebido → Em produção → Pronto para retirar → Retirado) e a cliente vê o
// andamento na página do pedido dela. Dá para imprimir a comanda (bobina de
// 58/80 mm ou folha comum) e avisar a cliente no WhatsApp.
// Som, impressão automática e pedidos já vistos ficam guardados neste aparelho.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { apiFetch, ApiError } from "@/lib/api-client";
import { AppShell } from "@/components/AppShell";
import {
  brDate,
  CHECKOUT_LABELS,
  webOrderHref,
  type LiveSiteOrder,
  type Progress,
} from "@/lib/checkout";
import { playChime, unlockChime } from "@/lib/chime";
import type { Courier } from "@/lib/store";
import { CourierSettlement, DeliveryActions, DeliveryInfo } from "@/components/LiveDelivery";

const POLL_MS = 20000;
const SEEN_KEY = "wc-ao-vivo-vistos";
const PRINT_KEY = "wc-ao-vivo-imprimir";
const SOUND_KEY = "wc-ao-vivo-som";

const STAGES: { key: Progress; label: string; tone: string }[] = [
  {
    key: "recebido",
    label: "Novos",
    tone: "border-sky-500/60 bg-sky-500/10 text-sky-200",
  },
  {
    key: "producao",
    label: "Em produção",
    tone: "border-purple-500/60 bg-purple-500/10 text-purple-200",
  },
  {
    key: "saiu",
    label: "🛵 Em entrega",
    tone: "border-sky-500/60 bg-sky-500/10 text-sky-200",
  },
  {
    key: "pronto",
    label: "Prontos",
    tone: "border-emerald-500/60 bg-emerald-500/10 text-emerald-200",
  },
  {
    key: "retirado",
    label: "Retirados / entregues hoje",
    tone: "border-neutral-600 bg-neutral-800/60 text-neutral-300",
  },
];

type DayFilter = "hoje" | "amanha" | "todas";

const brl = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function isoSP(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return d.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}

function waNumber(phone: string): string | null {
  const d = phone.replace(/\D/g, "");
  if (d.length < 10 || d.length > 13) return null;
  return d.startsWith("55") && d.length >= 12 ? d : `55${d}`;
}

function firstName(name: string) {
  const f = name.trim().split(/\s+/)[0] ?? "";
  return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : "";
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* aparelho sem armazenamento: segue sem guardar */
  }
}

function timeOf(iso: string) {
  return new Date(iso).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  });
}

export default function PedidosAoVivoPage() {
  const router = useRouter();
  const { status, accessToken, currentOrganizationId, organizations } =
    useAuth();
  const orgPath = `/api/v1/organizations/${currentOrganizationId}`;
  const org = organizations.find(
    (m) => m.organization.id === currentOrganizationId,
  )?.organization;
  const slug = org?.slug ?? "winner-cakes";
  const shopName = org?.name ?? "Winner Cakes";

  const [orders, setOrders] = useState<LiveSiteOrder[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<Progress>("recebido");
  const [day, setDay] = useState<DayFilter>("todas");
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [sound, setSound] = useState(true);
  const [soundReady, setSoundReady] = useState(false);
  const [autoPrint, setAutoPrint] = useState(false);
  const [printing, setPrinting] = useState<LiveSiteOrder | null>(null);
  const [lastCheck, setLastCheck] = useState<Date | null>(null);
  const [justReady, setJustReady] = useState<LiveSiteOrder | null>(null);
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [deliveryOn, setDeliveryOn] = useState(false);
  const [showSettlement, setShowSettlement] = useState(false);

  useEffect(() => {
    if (!accessToken || !currentOrganizationId) return;
    apiFetch<{ settings: { couriers?: Courier[]; delivery_enabled?: boolean } }>(
      `/api/v1/organizations/${currentOrganizationId}/store`,
      { accessToken },
    )
      .then((st) => {
        setCouriers(st.settings.couriers ?? []);
        setDeliveryOn(!!st.settings.delivery_enabled);
      })
      .catch(() => {});
  }, [accessToken, currentOrganizationId]);

  const seenRef = useRef<Set<string> | null>(null);
  const prefsRef = useRef({ sound: true, autoPrint: false });

  useEffect(() => {
    const s = readJson<boolean>(SOUND_KEY, true);
    const p = readJson<boolean>(PRINT_KEY, false);
    prefsRef.current = { sound: s, autoPrint: p };
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSound(s);
    setAutoPrint(p);
  }, []);

  // O navegador só deixa tocar som depois de um toque na tela.
  useEffect(() => {
    const on = () => {
      unlockChime();
      setSoundReady(true);
    };
    window.addEventListener("pointerdown", on, { once: true });
    return () => window.removeEventListener("pointerdown", on);
  }, []);

  // Mantém a tela do tablet/celular acesa enquanto o painel estiver aberto.
  useEffect(() => {
    type Sentinel = { release: () => Promise<void> };
    const nav = navigator as Navigator & {
      wakeLock?: { request: (t: "screen") => Promise<Sentinel> };
    };
    let lock: Sentinel | null = null;
    const grab = () => {
      if (document.visibilityState === "visible" && nav.wakeLock) {
        nav.wakeLock
          .request("screen")
          .then((l) => (lock = l))
          .catch(() => {});
      }
    };
    grab();
    document.addEventListener("visibilitychange", grab);
    return () => {
      document.removeEventListener("visibilitychange", grab);
      lock?.release().catch(() => {});
    };
  }, []);

  const printOrder = useCallback((o: LiveSiteOrder) => {
    setPrinting(o);
    setTimeout(() => window.print(), 150);
  }, []);

  const load = useCallback(async () => {
    if (!accessToken || !currentOrganizationId) return;
    try {
      const data = await apiFetch<LiveSiteOrder[]>(`${orgPath}/checkout/live`, {
        accessToken,
      });
      setOrders(data);
      setError(null);
      setLastCheck(new Date());
      setLoaded(true);

      // Pedido novo = ainda não visto neste aparelho. Na primeira vez que o
      // painel abre, tudo o que já existe conta como visto (sem tocar som).
      const first =
        seenRef.current === null && localStorage.getItem(SEEN_KEY) === null;
      const seen = seenRef.current ?? new Set(readJson<string[]>(SEEN_KEY, []));
      const novos = data.filter(
        (o) => o.stage === "recebido" && !seen.has(o.order_id),
      );
      for (const o of data) seen.add(o.order_id);
      seenRef.current = seen;
      writeJson(SEEN_KEY, [...seen].slice(-500));
      if (novos.length && !first) {
        setFresh((prev) => new Set([...prev, ...novos.map((o) => o.order_id)]));
        if (prefsRef.current.sound) {
          playChime();
          setTimeout(playChime, 1200);
        }
        if (prefsRef.current.autoPrint) printOrder(novos[0]);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Sem conexão. Tentando de novo…",
      );
    }
  }, [accessToken, currentOrganizationId, orgPath, printOrder]);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/login");
      return;
    }
    if (status !== "authenticated") return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      await load();
      if (alive) timer = setTimeout(tick, POLL_MS);
    };
    tick();
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [status, router, load]);

  // Aviso no título da aba quando há pedido novo.
  useEffect(() => {
    const n = fresh.size;
    document.title = n
      ? `(${n}) Pedido novo! · Winner Cakes`
      : "Pedidos ao vivo · Winner Cakes";
  }, [fresh]);

  const today = isoSP(0);
  const tomorrow = isoSP(1);
  const byDay = useMemo(
    () =>
      orders.filter((o) =>
        day === "hoje"
          ? o.pickup_date === today
          : day === "amanha"
            ? o.pickup_date === tomorrow
            : true,
      ),
    [orders, day, today, tomorrow],
  );
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const o of byDay) c[o.stage] = (c[o.stage] ?? 0) + 1;
    return c;
  }, [byDay]);
  const shown = byDay.filter((o) => o.stage === tab);

  async function move(o: LiveSiteOrder, statuses: string[]) {
    if (!accessToken) return;
    setBusy(o.order_id);
    try {
      for (const st of statuses) {
        await apiFetch(`${orgPath}/orders/${o.order_id}`, {
          method: "PATCH",
          body: JSON.stringify({ status: st }),
          accessToken,
        });
      }
      setFresh((prev) => {
        const next = new Set(prev);
        next.delete(o.order_id);
        return next;
      });
      if (statuses.at(-1) === "packaging") setJustReady(o);
      await load();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Não deu para mudar agora. Tente de novo.",
      );
    } finally {
      setBusy(null);
    }
  }

  function trackUrl(o: LiveSiteOrder) {
    return `${window.location.origin}${webOrderHref(slug, o.token)}`;
  }

  function waReady(o: LiveSiteOrder) {
    const n = waNumber(o.phone);
    if (!n) return null;
    const text =
      `Oi, ${firstName(o.name)}! 🎂 Seu pedido ${o.code} da ${shopName} está pronto para retirada em ` +
      `${o.pickup}${o.pickup_hours ? ` (${o.pickup_hours})` : ""}. ` +
      (o.paid
        ? "Já está pago, é só dizer o código. "
        : `Valor a pagar na retirada: ${brl(o.total)}. `) +
      `Acompanhe aqui: ${trackUrl(o)}`;
    return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
  }

  function waChat(o: LiveSiteOrder) {
    const n = waNumber(o.phone);
    return n ? `https://wa.me/${n}` : null;
  }

  function toggleSound() {
    const v = !sound;
    setSound(v);
    prefsRef.current.sound = v;
    writeJson(SOUND_KEY, v);
    if (v) {
      unlockChime();
      playChime();
    }
  }

  function toggleAutoPrint() {
    const v = !autoPrint;
    setAutoPrint(v);
    prefsRef.current.autoPrint = v;
    writeJson(PRINT_KEY, v);
  }

  if (status !== "authenticated") {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <p className="text-neutral-400">Carregando…</p>
      </main>
    );
  }

  const chip = (on: boolean) =>
    `rounded-full border px-3 py-1.5 text-sm transition ${on ? "border-rose-500 bg-rose-600/20 text-rose-200" : "border-neutral-700 text-neutral-300 hover:border-neutral-500"}`;
  const btn =
    "rounded-lg border px-3 py-2 text-sm font-medium transition disabled:opacity-40";

  return (
    <AppShell title="Pedidos ao vivo">
      <style>{`
        #comanda { display: none; }
        @media print {
          @page { size: 80mm auto; margin: 3mm; }
          html, body { background: #fff !important; }
          body > *:not(#comanda) { display: none !important; }
          #comanda { display: block !important; width: 72mm; color: #000; background: #fff; }
        }
      `}</style>

      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-neutral-400">
            Pedidos feitos pelo site aparecem aqui sozinhos, com som. Ao mudar a
            etapa, a cliente vê o andamento na página do pedido dela.
          </p>
          <div className="flex flex-wrap gap-2">
            <button onClick={toggleSound} className={chip(sound)}>
              {sound ? "🔔 Som ligado" : "🔕 Som desligado"}
            </button>
            <button onClick={toggleAutoPrint} className={chip(autoPrint)}>
              {autoPrint ? "🖨️ Imprimir novos: sim" : "🖨️ Imprimir novos: não"}
            </button>
          </div>
        </div>

        {sound && !soundReady && (
          <button
            onClick={() => {
              unlockChime();
              setSoundReady(true);
              playChime();
            }}
            className="fixed bottom-4 left-1/2 z-50 w-[min(92vw,30rem)] -translate-x-1/2 rounded-xl border border-amber-500/60 bg-amber-950/95 p-3 text-sm text-amber-100 shadow-2xl"
          >
            🔊 Toque aqui uma vez para liberar o som de aviso neste aparelho
          </button>
        )}
        {error && (
          <p className="rounded bg-red-950 p-3 text-sm text-red-300">{error}</p>
        )}

        {justReady && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/50 bg-emerald-500/10 p-3 text-sm text-emerald-100">
            <span>
              ✓ {justReady.code} pronto.{" "}
              {justReady.fulfillment === "delivery"
                ? "Agora escolha o entregador no pedido (em Prontos)."
                : `A página da ${firstName(justReady.name)} já mostra “Pronto para retirar”.`}
            </span>
            <span className="flex gap-2">
              {justReady.fulfillment !== "delivery" && waReady(justReady) && (
                <a
                  href={waReady(justReady)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setJustReady(null)}
                  className="rounded-lg bg-[#25d366] px-3 py-1.5 font-semibold text-white"
                >
                  Avisar no WhatsApp
                </a>
              )}
              <button
                onClick={() => setJustReady(null)}
                className="px-2 text-emerald-300"
              >
                Fechar
              </button>
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["todas", "Todas as datas"],
              ["hoje", `Para hoje (${brDate(today).slice(0, 5)})`],
              ["amanha", "Amanhã"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setDay(k)}
              className={chip(day === k)}
            >
              {label}
            </button>
          ))}
          <span className="ml-auto text-xs text-neutral-500">
            {lastCheck
              ? `Atualizado às ${lastCheck.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · confere a cada 20 s`
              : "Conferindo…"}
          </span>
        </div>

        {(deliveryOn || couriers.length > 0) && (
          <div className="space-y-2">
            <button
              onClick={() => setShowSettlement((v) => !v)}
              className="text-sm text-sky-300 underline"
            >
              {showSettlement ? "Fechar acerto" : "🛵 Acerto dos entregadores"}
            </button>
            {showSettlement && accessToken && (
              <CourierSettlement orgPath={orgPath} accessToken={accessToken} />
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {STAGES.filter((s) => s.key !== "saiu" || deliveryOn || (counts.saiu ?? 0) > 0).map((s) => (
            <button
              key={s.key}
              onClick={() => setTab(s.key)}
              className={`rounded-xl border p-3 text-left transition ${tab === s.key ? s.tone : "border-neutral-800 text-neutral-400 hover:border-neutral-600"}`}
            >
              <span className="block text-2xl font-bold tabular-nums">
                {counts[s.key] ?? 0}
              </span>
              <span className="text-sm">{s.label}</span>
            </button>
          ))}
        </div>

        {!loaded && !error && (
          <p className="py-10 text-center text-neutral-500">
            Carregando pedidos…
          </p>
        )}
        {loaded && shown.length === 0 && (
          <p className="rounded-xl border border-dashed border-neutral-800 py-10 text-center text-sm text-neutral-500">
            {tab === "recebido"
              ? "Nenhum pedido novo. Quando entrar um pelo site, toca o som e ele aparece aqui."
              : "Nada nesta etapa."}
          </p>
        )}

        <ul className="space-y-3">
          {shown.map((o) => {
            const isNew = fresh.has(o.order_id);
            const late = o.pickup_date < today && o.stage !== "retirado";
            return (
              <li
                key={o.order_id}
                className={`rounded-xl border p-4 ${isNew ? "animate-pulse border-sky-400 bg-sky-500/10" : "border-neutral-800 bg-neutral-950/50"}`}
                onClick={() =>
                  isNew &&
                  setFresh((prev) => {
                    const n = new Set(prev);
                    n.delete(o.order_id);
                    return n;
                  })
                }
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="flex items-center gap-2 text-lg font-bold">
                      {o.code}
                      {isNew && (
                        <span className="rounded bg-sky-500 px-2 py-0.5 text-xs font-semibold text-white">
                          NOVO
                        </span>
                      )}
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-medium ${o.paid ? "bg-emerald-950 text-emerald-300" : "bg-amber-950 text-amber-300"}`}
                      >
                        {o.paid
                          ? `Pago (${CHECKOUT_LABELS[o.payment]})`
                          : `A pagar na ${o.fulfillment === "delivery" ? "entrega" : "retirada"} · ${brl(o.total)}`}
                      </span>
                    </p>
                    <p className="text-sm text-neutral-300">
                      {o.name} · {o.phone}
                    </p>
                  </div>
                  <div
                    className={`text-right text-sm ${late ? "text-red-400" : o.pickup_date === today ? "text-emerald-300" : "text-neutral-300"}`}
                  >
                    <p className="font-semibold">
                      {(o.fulfillment === "delivery" ? "Entrega " : "Retira ") +
                        (o.pickup_date === today
                          ? "HOJE"
                          : o.pickup_date === tomorrow
                            ? "amanhã"
                            : brDate(o.pickup_date))}
                      {late ? " (atrasado)" : ""}
                    </p>
                    <p className="text-xs text-neutral-500">
                      {o.pickup}
                      {o.pickup_hours ? ` · ${o.pickup_hours}` : ""}
                    </p>
                    <p className="text-xs text-neutral-600">
                      pedido às {timeOf(o.created_at)}
                    </p>
                  </div>
                </div>

                {o.fulfillment === "delivery" && <DeliveryInfo o={o} />}
                <ul className="mt-3 space-y-1 rounded-lg bg-neutral-900/70 p-3 text-sm">
                  {o.lines.map((l, i) => (
                    <li key={i}>
                      <b>{l.qty}×</b> {l.name}
                      {l.choices_text && (
                        <span className="block pl-5 text-xs text-neutral-400">
                          {l.choices_text}
                        </span>
                      )}
                    </li>
                  ))}
                  {o.notes && (
                    <li className="pt-1 text-xs text-amber-200">
                      Obs.: {o.notes}
                    </li>
                  )}
                  {!!o.delivery_fee && (
                    <li className="pt-1 text-xs text-sky-300">
                      🛵 Taxa de entrega: {brl(o.delivery_fee)}
                    </li>
                  )}
                  {!!o.discount && (
                    <li className="pt-1 text-xs text-emerald-300">
                      🏷️ Cupom {o.coupon}: −{brl(o.discount)}
                    </li>
                  )}
                  <li className="pt-1 text-right font-semibold">
                    {brl(o.total)}
                  </li>
                </ul>

                <div className="mt-3 flex flex-wrap gap-2">
                  {o.stage === "recebido" && (
                    <button
                      disabled={busy === o.order_id}
                      onClick={() => move(o, ["production"])}
                      className={`${btn} border-purple-500/60 bg-purple-600/20 text-purple-100`}
                    >
                      ▶ Começar produção
                    </button>
                  )}
                  {(o.stage === "recebido" || o.stage === "producao") && (
                    <button
                      disabled={busy === o.order_id}
                      onClick={() => move(o, ["packaging"])}
                      className={`${btn} border-emerald-500/60 bg-emerald-600/20 text-emerald-100`}
                    >
                      {o.fulfillment === "delivery" ? "✓ Pronto para sair" : "✓ Pronto para retirar"}
                    </button>
                  )}
                  {(o.stage === "pronto" || o.stage === "saiu") && (
                    <button
                      disabled={busy === o.order_id}
                      onClick={() =>
                        move(o, o.paid ? ["delivered"] : ["paid", "delivered"])
                      }
                      className={`${btn} border-emerald-500/60 bg-emerald-600/30 text-emerald-50`}
                    >
                      {o.fulfillment === "delivery"
                        ? o.paid
                          ? "🏠 Foi entregue"
                          : `🏠 Entregue (recebido ${brl(o.total)})`
                        : o.paid
                          ? "🛍️ Cliente retirou"
                          : `💵 Recebi ${brl(o.total)} e retirou`}
                    </button>
                  )}
                  {o.stage === "pronto" && o.fulfillment !== "delivery" && waReady(o) && (
                    <a
                      href={waReady(o)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`${btn} border-[#25d366]/60 text-[#5ee08f]`}
                    >
                      Avisar que está pronto
                    </a>
                  )}
                  <button
                    onClick={() => printOrder(o)}
                    className={`${btn} border-neutral-700 text-neutral-200`}
                  >
                    🖨️ Imprimir
                  </button>
                  {waChat(o) && (o.stage !== "pronto" || o.fulfillment === "delivery") && (
                    <a
                      href={waChat(o)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`${btn} border-neutral-700 text-neutral-300`}
                    >
                      WhatsApp
                    </a>
                  )}
                  {o.stage !== "retirado" && (
                    <button
                      disabled={busy === o.order_id}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Cancelar o pedido ${o.code} de ${o.name}? O estoque reservado volta sozinho.`,
                          )
                        )
                          move(o, ["cancelled"]);
                      }}
                      className={`${btn} ml-auto border-transparent text-red-400 hover:border-red-500/40`}
                    >
                      Cancelar
                    </button>
                  )}
                </div>
                {o.fulfillment === "delivery" && accessToken && (
                  <DeliveryActions
                    o={o}
                    couriers={couriers}
                    orgPath={orgPath}
                    accessToken={accessToken}
                    slug={slug}
                    onChanged={load}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* Comanda para impressão (só aparece no papel), fora do layout do gestor. */}
      {typeof document !== "undefined" &&
        createPortal(
          <div
            id="comanda"
            style={{
              fontFamily: "monospace",
              fontSize: "12px",
              lineHeight: 1.35,
            }}
          >
            {printing && (
              <div>
                <p
                  style={{
                    textAlign: "center",
                    fontWeight: 700,
                    fontSize: "14px",
                  }}
                >
                  {shopName.toUpperCase()}
                </p>
                <p style={{ textAlign: "center" }}>Pedido pelo site</p>
                <p
                  style={{
                    textAlign: "center",
                    fontWeight: 700,
                    fontSize: "26px",
                    margin: "4px 0",
                  }}
                >
                  {printing.code}
                </p>
                <p>Cliente: {printing.name}</p>
                <p>WhatsApp: {printing.phone}</p>
                <p>
                  {printing.fulfillment === "delivery" ? "ENTREGA" : "Retirada"}:{" "}
                  {brDate(printing.pickup_date)}
                  {printing.pickup_hours ? ` · ${printing.pickup_hours}` : ""}
                </p>
                {printing.fulfillment === "delivery" ? (
                  <>
                    <p style={{ fontWeight: 700 }}>{printing.address}</p>
                    <p>Bairro: {printing.zone}</p>
                  </>
                ) : (
                  <p>Local: {printing.pickup}</p>
                )}
                <p>
                  Feito em:{" "}
                  {new Date(printing.created_at).toLocaleString("pt-BR", {
                    timeZone: "America/Sao_Paulo",
                  })}
                </p>
                <p>--------------------------------</p>
                {printing.lines.map((l, i) => (
                  <div key={i} style={{ marginBottom: "4px" }}>
                    <p style={{ fontWeight: 700 }}>
                      {l.qty}x {l.name}
                    </p>
                    {l.choices_text && <p> {l.choices_text}</p>}
                    <p style={{ textAlign: "right" }}>{brl(l.qty * l.price)}</p>
                  </div>
                ))}
                {printing.notes && <p>Obs.: {printing.notes}</p>}
                {!!printing.delivery_fee && <p>Taxa de entrega: {brl(printing.delivery_fee)}</p>}
                {!!printing.discount && (
                  <p>
                    Cupom {printing.coupon}: -{brl(printing.discount)}
                  </p>
                )}
                <p>--------------------------------</p>
                <p style={{ fontWeight: 700, fontSize: "14px" }}>
                  TOTAL: {brl(printing.total)}
                </p>
                <p style={{ fontWeight: 700 }}>
                  {printing.paid
                    ? `PAGO (${CHECKOUT_LABELS[printing.payment]})`
                    : printing.fulfillment === "delivery"
                      ? "COBRAR NA ENTREGA"
                      : "A PAGAR NA RETIRADA"}
                </p>
                <p>--------------------------------</p>
              </div>
            )}
          </div>,
          document.body,
        )}
    </AppShell>
  );
}

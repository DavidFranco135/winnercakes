"use client";

// Cartão fidelidade: a cliente digita o WhatsApp e vê os selos (sem mostrar
// nome nem dados). Cada pedido pago vale 1 selo; o resgate é feito na loja.

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { maskPhone, validPhone } from "@/lib/signup";
import type { LoyaltyCard, PublicStore } from "@/lib/store";

const RED = "#d73333";
const CREAM = "#fff1dc";
const CHOC = "#3b1a10";
const SLUG = "winner-cakes";
const PHONE_KEY = "wc-fidelidade-tel";

const field =
  "w-full rounded-2xl border border-[#f1d9c4] bg-white px-4 py-3 text-[15px] text-[#3b1a10] outline-none transition placeholder:text-[#a8857a] focus:border-[#d73333] focus:ring-2 focus:ring-[#d73333]/25";

export default function FidelidadePage() {
  const [info, setInfo] = useState<{ goal: number; reward: string; min: number; on: boolean } | null>(null);
  const [phone, setPhone] = useState("");
  const [card, setCard] = useState<LoyaltyCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<PublicStore>(`/api/v1/public/stores/${SLUG}`)
      .then((s) =>
        setInfo({
          goal: s.settings.loyalty_goal ?? 10,
          reward: s.settings.loyalty_reward ?? "",
          min: s.settings.loyalty_min_total ?? 0,
          on: !!s.settings.loyalty_enabled,
        })
      )
      .catch(() => setInfo({ goal: 10, reward: "", min: 0, on: true }));
    try {
      const saved = localStorage.getItem(PHONE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved) setPhone(saved);
    } catch {
      /* sem armazenamento */
    }
  }, []);

  async function look(e?: React.FormEvent) {
    e?.preventDefault();
    setError(null);
    if (!validPhone(phone)) return setError("Confira o WhatsApp: DDD + número.");
    setBusy(true);
    try {
      const c = await apiFetch<LoyaltyCard>(`/api/v1/public/stores/${SLUG}/loyalty`, {
        method: "POST",
        body: JSON.stringify({ phone }),
      });
      setCard(c);
      try {
        localStorage.setItem(PHONE_KEY, phone);
      } catch {
        /* sem armazenamento */
      }
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 429
          ? "Muitas consultas seguidas. Tente de novo daqui a pouco."
          : err instanceof ApiError
            ? err.message
            : "Sem conexão. Tente de novo."
      );
    } finally {
      setBusy(false);
    }
  }

  const goal = card?.goal ?? info?.goal ?? 10;
  const reward = card?.reward || info?.reward || "um presente";

  return (
    <main className="min-h-dvh font-[family-name:var(--font-sans)]" style={{ background: CREAM, color: CHOC }}>
      <header className="flex flex-col items-center gap-4 px-6 pb-16 pt-10 text-center" style={{ background: RED }}>
        <a href="/" aria-label="Voltar para a loja">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/winner-logo-branco.png" alt="Winner Cakes" className="h-20 w-auto sm:h-24" />
        </a>
        <h1 className="font-[family-name:var(--font-display)] text-3xl font-semibold text-[#fff1dc] sm:text-4xl">
          Cartão fidelidade
        </h1>
        <p className="max-w-sm text-sm text-[#ffd9cf]">
          Cada pedido vale 1 selo{info?.min ? ` (a partir de R$ ${info.min.toFixed(2).replace(".", ",")})` : ""}. Juntou {goal},
          ganhou <b className="text-white">{reward}</b> 🎁
        </p>
      </header>

      <div className="mx-auto -mt-10 max-w-md space-y-4 px-4 pb-14">
        <div className="rounded-[28px] bg-[#fffdf8] p-5 shadow-xl shadow-[#3b1a10]/10 sm:p-7">
          {info && !info.on ? (
            <p className="py-6 text-center text-sm">O cartão fidelidade não está ativo no momento.</p>
          ) : (
            <form onSubmit={look} className="space-y-3">
              <label className="block space-y-1.5">
                <span className="text-sm font-semibold">Seu WhatsApp</span>
                <input
                  className={field}
                  value={phone}
                  onChange={(e) => {
                    setPhone(maskPhone(e.target.value));
                    setCard(null);
                  }}
                  inputMode="tel"
                  autoComplete="tel-national"
                  placeholder="(21) 99999-9999"
                />
              </label>
              {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
              <button
                disabled={busy}
                className="w-full rounded-full py-3.5 text-[15px] font-semibold text-white shadow-lg transition hover:brightness-110 disabled:opacity-60"
                style={{ background: RED }}
              >
                {busy ? "Consultando…" : "Ver meus selos"}
              </button>
            </form>
          )}

          {card && (
            <div className="mt-6 space-y-4">
              {!card.found ? (
                <p className="text-center text-sm">
                  Ainda não encontramos pedidos com esse número. Faça seu primeiro pedido e comece a juntar selos! 🍰
                </p>
              ) : (
                <>
                  <div
                    className="grid gap-2.5 rounded-3xl border-2 border-dashed border-[#f1c9b4] bg-white p-4"
                    style={{ gridTemplateColumns: `repeat(${goal <= 10 ? 5 : 6}, minmax(0, 1fr))` }}
                  >
                    {Array.from({ length: goal }, (_, i) => {
                      const on = i < card.stamps;
                      const last = i === goal - 1;
                      return (
                        <div
                          key={i}
                          className={`flex aspect-square items-center justify-center rounded-full text-lg transition ${
                            on ? "shadow-md" : "border-2 border-[#f1d9c4] text-[#d9b6a6]"
                          }`}
                          style={on ? { background: RED } : undefined}
                        >
                          {on ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src="/brand/winner-mark.png" alt="selo" className="h-[70%] w-[70%] object-contain" />
                          ) : last ? (
                            "🎁"
                          ) : (
                            <span className="text-xs font-semibold">{i + 1}</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {card.available > 0 ? (
                    <div className="rounded-2xl bg-emerald-50 p-4 text-center">
                      <p className="text-lg font-bold text-emerald-700">🎉 Cartão completo!</p>
                      <p className="text-sm text-emerald-800">
                        Você ganhou <b>{reward}</b>
                        {card.available > 1 ? ` (${card.available} prêmios)` : ""}. Peça na loja ou avise no próximo pedido.
                      </p>
                    </div>
                  ) : (
                    <p className="text-center text-[15px]">
                      Você tem <b>{card.stamps}</b> de <b>{goal}</b> selos. Faltam <b>{goal - card.stamps}</b> para ganhar {reward}!
                    </p>
                  )}
                  {card.redeemed > 0 && (
                    <p className="text-center text-xs text-[#7a5146]">Você já ganhou {card.redeemed} prêmio(s). Obrigada pela preferência 💛</p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        <a href="/" className="block text-center text-sm font-semibold" style={{ color: RED }}>
          ← Ver o cardápio
        </a>
      </div>
    </main>
  );
}

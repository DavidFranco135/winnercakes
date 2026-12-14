"use client";

// Montagem pelo cliente (kits, bolos sob encomenda): etapas com opções, cada
// opção podendo somar ao preço. Fica em Produtos → Editar.

import type { ProductOptionGroup, StoreFlavor } from "@/lib/store";

const input = "rounded border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-sm placeholder:text-neutral-600";

function uid(prefix: string) {
  return `${prefix}${Math.random().toString(36).slice(2, 8)}`;
}

// Modelos prontos para começar rápido (a dona troca nomes e preços).
const PRESETS: { label: string; make: (flavors: StoreFlavor[]) => ProductOptionGroup }[] = [
  {
    label: "Tamanho",
    make: () => ({
      id: uid("g"),
      title: "Tamanho",
      min: 1,
      max: 1,
      options: [
        { id: uid("o"), name: "10 pessoas", price: 0, available: true },
        { id: uid("o"), name: "20 pessoas", price: 0, available: true },
        { id: uid("o"), name: "30 pessoas", price: 0, available: true },
      ],
    }),
  },
  {
    label: "Sabor do bolo (dos sabores do site)",
    make: (flavors) => ({
      id: uid("g"),
      title: "Sabor do bolo",
      min: 1,
      max: 1,
      options: flavors.map((f) => ({ id: uid("o"), name: f.name, price: 0, available: true })),
    }),
  },
  {
    label: "Sabores de docinhos",
    make: () => ({
      id: uid("g"),
      title: "Sabores dos docinhos",
      min: 1,
      max: 3,
      options: ["Brigadeiro", "Beijinho", "Ninho", "Cajuzinho"].map((n) => ({ id: uid("o"), name: n, price: 0, available: true })),
    }),
  },
  {
    label: "Adicionais",
    make: () => ({
      id: uid("g"),
      title: "Adicionais",
      min: 0,
      max: 5,
      options: [
        { id: uid("o"), name: "+25 docinhos", price: 0, available: true },
        { id: uid("o"), name: "Topo de bolo personalizado", price: 0, available: true },
      ],
    }),
  },
];

export function BuilderEditor({
  groups,
  onChange,
  flavors,
  leadDays,
  onLeadDays,
  dailyLimit,
  onDailyLimit,
}: {
  groups: ProductOptionGroup[];
  onChange: (next: ProductOptionGroup[]) => void;
  flavors: StoreFlavor[];
  leadDays: string;
  onLeadDays: (v: string) => void;
  dailyLimit: string;
  onDailyLimit: (v: string) => void;
}) {
  const setGroup = (i: number, patch: Partial<ProductOptionGroup>) =>
    onChange(groups.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= groups.length) return;
    const next = [...groups];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <div className="space-y-3 rounded-lg border border-neutral-800 p-3">
      <div>
        <p className="text-sm font-medium">🧩 Montagem pelo cliente (opcional)</p>
        <p className="text-xs text-neutral-500">
          Para kits e bolos sob encomenda: o cliente escolhe em etapas (tamanho, sabor, docinhos, adicionais) e o preço
          muda sozinho. O preço acima é o valor base; cada opção pode somar. Sem etapas, o produto é vendido como está
          (kit pronto).
        </p>
      </div>

      {groups.map((g, i) => (
        <div key={g.id} className="space-y-2 rounded-lg bg-neutral-900/60 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-neutral-500">{i + 1}.</span>
            <input
              className={`${input} min-w-0 flex-1`}
              value={g.title}
              maxLength={80}
              onChange={(e) => setGroup(i, { title: e.target.value })}
              placeholder="Nome da etapa (ex.: Sabores dos docinhos)"
            />
            <button type="button" onClick={() => move(i, -1)} className="px-1.5 text-neutral-400 hover:text-white" aria-label="Subir">↑</button>
            <button type="button" onClick={() => move(i, 1)} className="px-1.5 text-neutral-400 hover:text-white" aria-label="Descer">↓</button>
            <button
              type="button"
              onClick={() => onChange(groups.filter((_, j) => j !== i))}
              className="rounded border border-red-900 px-2 py-1 text-xs text-red-400 hover:bg-red-950"
            >
              Apagar etapa
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-400">
            Cliente escolhe de
            <input
              type="number"
              min={0}
              max={50}
              value={g.min}
              onChange={(e) => setGroup(i, { min: Math.max(0, Math.min(50, Number(e.target.value) || 0)) })}
              className={`${input} w-14`}
            />
            a
            <input
              type="number"
              min={1}
              max={50}
              value={g.max}
              onChange={(e) => setGroup(i, { max: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })}
              className={`${input} w-14`}
            />
            opção(ões) {g.min === 0 ? "· etapa opcional" : ""}
          </div>
          <ul className="space-y-1.5">
            {g.options.map((o, k) => (
              <li key={o.id} className="flex flex-wrap items-center gap-2">
                <input
                  className={`${input} min-w-0 flex-1`}
                  value={o.name}
                  maxLength={80}
                  onChange={(e) =>
                    setGroup(i, { options: g.options.map((x, j) => (j === k ? { ...x, name: e.target.value } : x)) })
                  }
                  placeholder="Opção"
                />
                <span className="text-xs text-neutral-500">+ R$</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={o.price ?? 0}
                  onChange={(e) =>
                    setGroup(i, {
                      options: g.options.map((x, j) => (j === k ? { ...x, price: Math.max(0, Number(e.target.value) || 0) } : x)),
                    })
                  }
                  className={`${input} w-24`}
                />
                <label className="flex items-center gap-1 text-xs text-neutral-400">
                  <input
                    type="checkbox"
                    checked={o.available !== false}
                    onChange={(e) =>
                      setGroup(i, {
                        options: g.options.map((x, j) => (j === k ? { ...x, available: e.target.checked } : x)),
                      })
                    }
                  />
                  tem
                </label>
                <button
                  type="button"
                  onClick={() => setGroup(i, { options: g.options.filter((_, j) => j !== k) })}
                  className="px-1.5 text-xs text-red-400 hover:underline"
                  aria-label="Apagar opção"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => setGroup(i, { options: [...g.options, { id: uid("o"), name: "", price: 0, available: true }] })}
            className="text-xs text-blue-400 hover:underline"
          >
            + Adicionar opção
          </button>
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-neutral-500">Adicionar etapa:</span>
        {PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => onChange([...groups, p.make(flavors)])}
            className="rounded-full border border-neutral-700 px-3 py-1 hover:bg-neutral-900"
          >
            + {p.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => onChange([...groups, { id: uid("g"), title: "", min: 1, max: 1, options: [] }])}
          className="rounded-full border border-neutral-700 px-3 py-1 hover:bg-neutral-900"
        >
          + Em branco
        </button>
      </div>

      <div className="grid gap-3 border-t border-neutral-800 pt-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="block text-xs text-neutral-500">Antecedência mínima para retirar (dias)</span>
          <input
            type="number"
            min={0}
            max={365}
            value={leadDays}
            onChange={(e) => onLeadDays(e.target.value)}
            placeholder="Ex.: 3"
            className={`${input} w-28`}
          />
        </label>
        <label className="block space-y-1">
          <span className="block text-xs text-neutral-500">Limite por dia de retirada (vazio = sem limite)</span>
          <input
            type="number"
            min={0}
            max={365}
            value={dailyLimit}
            onChange={(e) => onDailyLimit(e.target.value)}
            placeholder="Ex.: 5"
            className={`${input} w-28`}
          />
        </label>
      </div>
    </div>
  );
}

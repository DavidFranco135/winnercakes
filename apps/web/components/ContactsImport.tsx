"use client";

// Importar clientes de uma vez: arquivo de contatos do celular (.vcf), planilha
// do Google Contatos (.csv) ou uma lista colada (nome e telefone por linha).
// Quem já está em Clientes (mesmo telefone) é pulado. Tudo é lido aqui no
// navegador; só os clientes escolhidos são enviados ao cadastro.

import { useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { Customer } from "@/lib/types";

type Row = { key: string; name: string; phone: string; birth: string | null };

function digits(v: string | null | undefined) {
  return (v ?? "").replace(/\D/g, "");
}

// Compara telefones pelos últimos 10–11 dígitos (com ou sem 55 e o 9).
function phoneKey(v: string | null | undefined): string {
  let d = digits(v);
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length === 11 && d[2] === "9") return d.slice(0, 2) + d.slice(3);
  return d;
}

function validPhone(v: string): boolean {
  let d = digits(v);
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  return d.length === 10 || d.length === 11;
}

function prettyPhone(v: string): string {
  let d = digits(v);
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return v.trim();
}

function cleanName(v: string): string {
  return v.replace(/\s+/g, " ").replace(/^[\s,;"']+|[\s,;"']+$/g, "").slice(0, 200);
}

function parseBirth(v: string | undefined): string | null {
  if (!v) return null;
  const t = v.trim();
  let m = t.match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // 25/12/1990
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null; // sem ano (--12-25) não dá para salvar
}

function decodeQP(text: string, charsetUtf8: boolean): string {
  const bytes: number[] = [];
  const raw = text.replace(/=\r?\n/g, "");
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "=" && /^[0-9A-F]{2}$/i.test(raw.slice(i + 1, i + 3))) {
      bytes.push(parseInt(raw.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(raw.charCodeAt(i));
  }
  try {
    return new TextDecoder(charsetUtf8 ? "utf-8" : "latin1").decode(new Uint8Array(bytes));
  } catch {
    return raw;
  }
}

function parseVcf(text: string): Row[] {
  // Junta linhas dobradas (começam com espaço) e quebras do quoted-printable.
  const unfolded = text.replace(/\r\n/g, "\n").replace(/=\n/g, "").replace(/\n[ \t]/g, "");
  const rows: Row[] = [];
  for (const card of unfolded.split(/BEGIN:VCARD/i).slice(1)) {
    let name = "";
    let n = "";
    const phones: { v: string; cell: boolean }[] = [];
    let birth: string | null = null;
    for (const line of card.split("\n")) {
      const idx = line.indexOf(":");
      if (idx < 0) continue;
      const head = line.slice(0, idx).toUpperCase();
      let value = line.slice(idx + 1).trim();
      if (head.includes("ENCODING=QUOTED-PRINTABLE")) value = decodeQP(value, !head.includes("CHARSET=") || head.includes("UTF-8"));
      const prop = head.split(";")[0].replace(/^ITEM\d+\./, "");
      if (prop === "FN") name = value;
      else if (prop === "N") n = value.split(";").filter(Boolean).reverse().join(" ");
      else if (prop === "TEL") phones.push({ v: value, cell: /CELL|MOBILE|WHATSAPP/.test(head) });
      else if (prop === "BDAY") birth = parseBirth(value);
    }
    const phone = (phones.find((p) => p.cell && validPhone(p.v)) ?? phones.find((p) => validPhone(p.v)))?.v;
    if (!phone) continue;
    rows.push({ key: "", name: cleanName(name || n), phone, birth });
  }
  return rows;
}

function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function parseCsv(text: string): Row[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const sep = (lines[0].match(/;/g)?.length ?? 0) > (lines[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const header = splitCsvLine(lines[0], sep).map((h) => h.trim().toLowerCase());
  const find = (...names: string[]) => header.findIndex((h) => names.some((n) => h === n));
  const nameCol = find("name", "nome", "nome completo", "full name");
  const first = find("first name", "given name", "primeiro nome", "nome");
  const middle = find("middle name", "additional name");
  const last = find("last name", "family name", "sobrenome");
  const phoneCols = header
    .map((h, i) => (/(phone|telefone|celular|whatsapp|fone)/.test(h) && !/(type|label|tipo)/.test(h) ? i : -1))
    .filter((i) => i >= 0);
  const birthCol = header.findIndex((h) => /(birthday|aniversário|aniversario|nascimento)/.test(h));
  const rows: Row[] = [];
  for (const line of lines.slice(1)) {
    const c = splitCsvLine(line, sep);
    const name =
      (nameCol >= 0 && c[nameCol]) ||
      [first, middle, last].filter((i) => i >= 0).map((i) => c[i] ?? "").join(" ");
    // Uma célula pode ter vários números ("21 9999-0000 ::: 21 3333-0000").
    const phone = phoneCols
      .flatMap((i) => (c[i] ?? "").split(/:::|\/|\|/))
      .map((p) => p.trim())
      .find(validPhone);
    if (!phone) continue;
    rows.push({ key: "", name: cleanName(name), phone, birth: birthCol >= 0 ? parseBirth(c[birthCol]) : null });
  }
  return rows;
}

// Lista colada: "Maria Silva - (21) 99999-0000" (uma pessoa por linha).
function parsePasted(text: string): Row[] {
  const rows: Row[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/(\+?\(?\d[\d\s().-]{8,}\d)/);
    if (!m || !validPhone(m[1])) continue;
    const name = cleanName(line.replace(m[1], " ").replace(/[-–:|;,]+/g, " "));
    rows.push({ key: "", name, phone: m[1], birth: null });
  }
  return rows;
}

export function ContactsImport({
  customers,
  orgPath,
  accessToken,
  onDone,
}: {
  customers: Customer[];
  orgPath: string;
  accessToken: string | null;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [paste, setPaste] = useState("");
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const existing = useMemo(() => new Set(customers.map((c) => phoneKey(c.phone)).filter(Boolean)), [customers]);

  function load(list: Row[]) {
    const seen = new Set<string>();
    const out: Row[] = [];
    for (const r of list) {
      const key = phoneKey(r.phone);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ ...r, key, name: r.name.length >= 2 ? r.name : `Cliente ${digits(r.phone).slice(-4)}` });
    }
    setRows(out);
    setSkip(new Set());
    setMessage(out.length ? null : "Não achei nenhum contato com telefone válido nesse arquivo.");
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();
    if (/BEGIN:VCARD/i.test(text)) load(parseVcf(text));
    else if (/\.csv$/i.test(file.name) || text.includes(",") || text.includes(";")) load(parseCsv(text));
    else load(parsePasted(text));
  }

  const fresh = rows.filter((r) => !existing.has(r.key));
  const chosen = fresh.filter((r) => !skip.has(r.key));

  async function importAll() {
    if (!accessToken || chosen.length === 0) return;
    let done = 0;
    let failed = 0;
    setProgress({ done, total: chosen.length, failed });
    const queue = [...chosen];
    const worker = async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        try {
          await apiFetch(`${orgPath}/customers`, {
            method: "POST",
            accessToken,
            body: JSON.stringify({
              name: r.name,
              phone: prettyPhone(r.phone),
              birth_date: r.birth || null,
              notes: "Importado dos contatos.",
            }),
          });
        } catch (err) {
          failed++;
          if (!(err instanceof ApiError)) await new Promise((res) => setTimeout(res, 800));
        }
        done++;
        setProgress({ done, total: chosen.length, failed });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setMessage(
      `${done - failed} ${done - failed === 1 ? "cliente importado" : "clientes importados"}` +
        (failed ? ` · ${failed} não entraram (confira e tente de novo)` : "") +
        "."
    );
    setProgress(null);
    setRows([]);
    onDone();
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="rounded-lg border border-neutral-700 px-4 py-2 text-sm hover:bg-neutral-900"
      >
        ⬆ Importar contatos
      </button>
    );
  }

  return (
    <div className="space-y-4 rounded-xl border border-neutral-700 bg-neutral-950/60 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold">⬆ Importar contatos de uma vez</p>
          <p className="text-sm text-neutral-400">
            Envie o arquivo de contatos do celular (<b>.vcf</b>) ou a planilha do Google Contatos (<b>.csv</b>), ou cole
            uma lista com nome e telefone, uma pessoa por linha. Quem já está em Clientes é pulado.
          </p>
        </div>
        <button onClick={() => { setOpen(false); setRows([]); setMessage(null); }} className="text-sm text-neutral-400 hover:text-white">
          Fechar
        </button>
      </div>

      {rows.length === 0 && !progress && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-neutral-600 p-6 text-center text-sm hover:bg-neutral-900">
            <span className="text-2xl">📇</span>
            <span className="font-medium">Escolher arquivo (.vcf ou .csv)</span>
            <input type="file" accept=".vcf,.csv,.txt,text/vcard,text/csv,text/plain" onChange={onFile} className="hidden" />
          </label>
          <div className="space-y-2">
            <textarea
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
              rows={5}
              placeholder={"Maria Silva - (21) 99999-0000\nJoão 21988887777"}
              className="w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm"
            />
            <button
              onClick={() => load(parsePasted(paste))}
              disabled={!paste.trim()}
              className="w-full rounded-lg border border-neutral-700 px-3 py-2 text-sm hover:bg-neutral-900 disabled:opacity-40"
            >
              Ler lista colada
            </button>
          </div>
        </div>
      )}

      {rows.length > 0 && !progress && (
        <div className="space-y-3">
          <p className="text-sm">
            Encontrei <b>{rows.length}</b> contatos: <b className="text-emerald-400">{fresh.length} novos</b>
            {rows.length - fresh.length > 0 && <span className="text-neutral-500"> · {rows.length - fresh.length} já estão em Clientes</span>}
            . Desmarque quem não for cliente.
          </p>
          <div className="flex gap-3 text-xs">
            <button onClick={() => setSkip(new Set())} className="text-blue-400 hover:underline">Marcar todos</button>
            <button onClick={() => setSkip(new Set(fresh.map((r) => r.key)))} className="text-blue-400 hover:underline">Desmarcar todos</button>
          </div>
          <ul className="max-h-80 divide-y divide-neutral-800 overflow-y-auto rounded-lg border border-neutral-800">
            {fresh.map((r) => (
              <li key={r.key} className="flex items-center gap-3 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  checked={!skip.has(r.key)}
                  onChange={(e) =>
                    setSkip((prev) => {
                      const s = new Set(prev);
                      if (e.target.checked) s.delete(r.key);
                      else s.add(r.key);
                      return s;
                    })
                  }
                  className="h-4 w-4 accent-rose-500"
                />
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                <span className="shrink-0 text-neutral-400">{prettyPhone(r.phone)}</span>
                {r.birth && <span className="shrink-0 text-xs text-pink-300">🎂 {r.birth.slice(8, 10)}/{r.birth.slice(5, 7)}</span>}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={importAll}
              disabled={chosen.length === 0}
              className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold hover:bg-blue-500 disabled:opacity-40"
            >
              Importar {chosen.length} {chosen.length === 1 ? "cliente" : "clientes"}
            </button>
            <button onClick={() => setRows([])} className="rounded-lg border border-neutral-700 px-4 py-2 text-sm">
              Escolher outro arquivo
            </button>
          </div>
        </div>
      )}

      {progress && (
        <div className="space-y-2">
          <p className="text-sm">Importando… {progress.done} de {progress.total}</p>
          <div className="h-2 overflow-hidden rounded-full bg-neutral-800">
            <div className="h-full bg-emerald-500 transition-[width]" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </div>
          <p className="text-xs text-neutral-500">Não feche esta tela até terminar.</p>
        </div>
      )}
      {message && <p className="rounded-lg bg-neutral-900 p-3 text-sm text-neutral-200">{message}</p>}
    </div>
  );
}

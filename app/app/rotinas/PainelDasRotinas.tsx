"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import type { CodigoDaRotina, ResultadoDaRotina } from "@/lib/empresas/rotinas";

interface Rotina {
  codigo: CodigoDaRotina;
  nome: string;
  faz: string;
  alcance: string;
  ativa: boolean;
  desde: string | null;
  ultima: ResultadoDaRotina | null;
}

async function enviar(url: string, method: string, corpo?: unknown): Promise<unknown> {
  const resposta = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const json = (await resposta.json().catch(() => null)) as { data?: unknown; error?: { message?: string } } | null;
  if (!resposta.ok) throw new Error(json?.error?.message ?? "Não foi possível salvar.");
  return json?.data;
}

const dataHora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function PainelDasRotinas({
  rotinas,
  ultimaExecucao,
  podeEditar,
}: {
  rotinas: Rotina[];
  ultimaExecucao: { em: string; origem: "agendada" | "manual" } | null;
  podeEditar: boolean;
}) {
  const router = useRouter();
  const [ocupado, setOcupado] = React.useState<string | null>(null);
  // Mostra o estado novo do interruptor na hora; o refresh confirma.
  const [ativas, setAtivas] = React.useState<Record<string, boolean>>(() =>
    Object.fromEntries(rotinas.map((r) => [r.codigo, r.ativa])),
  );

  async function alternar(r: Rotina) {
    const nova = !ativas[r.codigo];
    setAtivas((a) => ({ ...a, [r.codigo]: nova }));
    setOcupado(r.codigo);
    try {
      await enviar("/api/v1/rotinas", "PATCH", { codigo: r.codigo, ativa: nova });
      toast.success(nova ? `"${r.nome}" ligada.` : `"${r.nome}" desligada.`);
      router.refresh();
    } catch (e) {
      setAtivas((a) => ({ ...a, [r.codigo]: !nova }));
      toast.error(e instanceof Error ? e.message : "Não foi possível salvar.");
    } finally {
      setOcupado(null);
    }
  }

  async function rodarAgora() {
    setOcupado("rodar");
    try {
      const resultado = (await enviar("/api/v1/rotinas/executar", "POST")) as Record<string, ResultadoDaRotina>;
      const total = Object.values(resultado ?? {}).reduce((s, r) => s + r.criados, 0);
      toast.success(total === 0 ? "Rotinas executadas: nada novo para criar." : `Rotinas executadas: ${total} item(ns) criado(s).`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível executar.");
    } finally {
      setOcupado(null);
    }
  }

  const algumaLigada = Object.values(ativas).some(Boolean);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4">
        <p className="text-sm text-text-muted" data-testid="ultima-execucao">
          {ultimaExecucao
            ? `Última execução: ${dataHora(ultimaExecucao.em)} (${ultimaExecucao.origem === "manual" ? "manual" : "agendada"})`
            : "As rotinas ainda não rodaram nenhuma vez."}
        </p>
        {podeEditar ? (
          <button
            type="button"
            onClick={rodarAgora}
            disabled={ocupado !== null || !algumaLigada}
            className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
            title={algumaLigada ? "Executa as rotinas ligadas agora" : "Ligue ao menos uma rotina"}
          >
            {ocupado === "rodar" ? "Executando…" : "Rodar agora"}
          </button>
        ) : null}
      </div>

      <ul className="flex flex-col gap-3">
        {rotinas.map((r) => {
          const ligada = ativas[r.codigo];
          return (
            <li
              key={r.codigo}
              className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 sm:flex-row sm:items-start"
              data-testid="rotina"
              data-codigo={r.codigo}
              data-ativa={ligada ? "sim" : "nao"}
            >
              <div className="min-w-0 flex-1">
                <h2 className="font-medium text-text">{r.nome}</h2>
                <p className="mt-1 text-sm text-text-muted">{r.faz}</p>
                <p className="mt-1 text-xs text-text-muted">
                  {r.alcance}
                  {ligada && r.desde ? ` Ligada em ${dataHora(r.desde)}.` : ""}
                </p>
                {r.ultima ? (
                  <p className="mt-2 text-xs text-text-muted">
                    Última execução: {r.ultima.criados} criado(s)
                    {r.ultima.erros ? `, ${r.ultima.erros} erro(s)` : ""}
                    {r.ultima.amostra.length ? ` · ${r.ultima.amostra.join(", ")}` : ""}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={ligada}
                aria-label={`${ligada ? "Desligar" : "Ligar"} ${r.nome}`}
                disabled={!podeEditar || ocupado !== null}
                onClick={() => alternar(r)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${ligada ? "bg-primary" : "bg-muted"}`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${ligada ? "translate-x-5" : ""}`}
                />
              </button>
            </li>
          );
        })}
      </ul>
      {!podeEditar ? (
        <p className="text-xs text-text-muted">Só gestores e administradores ligam ou desligam rotinas.</p>
      ) : null}
    </div>
  );
}

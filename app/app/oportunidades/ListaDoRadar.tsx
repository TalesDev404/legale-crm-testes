"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { ROTULO_DO_SINAL, type SinalDoRadar } from "@/lib/empresas/radar";

type Sinal = SinalDoRadar & { responsavelNome: string | null };

async function enviar(url: string, corpo: unknown): Promise<{ tipo?: string; id?: string } | null> {
  const resposta = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  const json = (await resposta.json().catch(() => null)) as {
    data?: { tipo?: string; id?: string };
    error?: { message?: string };
  } | null;
  if (!resposta.ok) throw new Error(json?.error?.message ?? "Não foi possível concluir.");
  return json?.data ?? null;
}

const COR_DA_PRIORIDADE: Record<1 | 2 | 3, string> = {
  1: "bg-red-500",
  2: "bg-amber-500",
  3: "bg-sky-500",
};

export function ListaDoRadar({ sinais, podeAgir }: { sinais: Sinal[]; podeAgir: boolean }) {
  const router = useRouter();
  const [ocupado, setOcupado] = React.useState<string | null>(null);
  // Some da lista na hora; o refresh do servidor confirma depois.
  const [resolvidos, setResolvidos] = React.useState<Set<string>>(() => new Set());

  const tirar = (chave: string) => setResolvidos((atual) => new Set(atual).add(chave));

  async function agir(s: Sinal) {
    setOcupado(s.chave);
    try {
      const r = await enviar("/api/v1/oportunidades/agir", { chave: s.chave });
      tirar(s.chave);
      const href = r?.tipo === "negocio" ? `/app/leads/${r.id}` : "/app/tasks";
      toast.success(r?.tipo === "negocio" ? "Negócio criado no funil." : "Tarefa criada.", {
        action: { label: "Abrir", onClick: () => router.push(href) },
      });
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível concluir.");
      router.refresh();
    } finally {
      setOcupado(null);
    }
  }

  async function dispensar(s: Sinal, dias: number | null) {
    setOcupado(s.chave);
    try {
      await enviar("/api/v1/oportunidades/dispensar", { chave: s.chave, dias });
      tirar(s.chave);
      toast.success(dias ? `Dispensado por ${dias} dias.` : "Não aparece mais.");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível dispensar.");
    } finally {
      setOcupado(null);
    }
  }

  const lista = sinais.filter((s) => !resolvidos.has(s.chave));
  if (lista.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-text-muted">
        Nada pedindo ação agora. Renovações, clientes esfriando e propostas paradas aparecem aqui sozinhos.
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-2" data-testid="lista-do-radar">
      {lista.map((s) => (
        <li
          key={s.chave}
          className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 sm:flex-row sm:items-center"
          data-testid="sinal-do-radar"
          data-tipo={s.tipo}
        >
          <span
            className={`hidden h-2.5 w-2.5 shrink-0 rounded-full sm:block ${COR_DA_PRIORIDADE[s.prioridade]}`}
            aria-hidden
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="rounded-sm bg-muted px-1.5 py-0.5 text-[11px] font-medium text-text-muted">
                {ROTULO_DO_SINAL[s.tipo]}
              </span>
              {s.empresaId ? (
                <Link href={`/app/empresas/${s.empresaId}`} className="truncate font-medium text-text hover:underline">
                  {s.titulo}
                </Link>
              ) : s.leadId ? (
                <Link href={`/app/leads/${s.leadId}`} className="truncate font-medium text-text hover:underline">
                  {s.titulo}
                </Link>
              ) : (
                <span className="truncate font-medium text-text">{s.titulo}</span>
              )}
            </div>
            <p className="mt-1 text-sm text-text-muted">{s.motivo}</p>
            <p className="mt-0.5 text-xs text-text-muted">
              Responsável: {s.responsavelNome ?? "sem responsável"}
              {s.leadId && s.empresaId ? (
                <>
                  {" · "}
                  <Link href={`/app/leads/${s.leadId}`} className="underline-offset-2 hover:underline">
                    abrir negócio
                  </Link>
                </>
              ) : null}
            </p>
          </div>
          {podeAgir ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={ocupado !== null}
                onClick={() => agir(s)}
                className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
              >
                {ocupado === s.chave ? "Salvando…" : s.rotuloDaAcao}
              </button>
              <button
                type="button"
                disabled={ocupado !== null}
                onClick={() => dispensar(s, 30)}
                className="rounded-md border border-border px-3 py-1.5 text-xs text-text-muted hover:text-text disabled:opacity-50"
                title="Some da lista por 30 dias"
              >
                Dispensar 30 dias
              </button>
              <button
                type="button"
                disabled={ocupado !== null}
                onClick={() => dispensar(s, null)}
                className="text-xs text-text-muted underline-offset-2 hover:text-text hover:underline disabled:opacity-50"
              >
                Não mostrar mais
              </button>
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

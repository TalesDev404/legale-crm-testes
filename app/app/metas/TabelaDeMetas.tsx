"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { ritmo, type Desempenho, type MetaDaPessoa } from "@/lib/empresas/metas";

interface Linha {
  pessoa: { id: string; nome: string };
  desempenho: Desempenho;
  meta: MetaDaPessoa | null;
}

const brl = (cents: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).format(cents / 100);

const COR = {
  batida: "bg-emerald-500",
  no_ritmo: "bg-sky-500",
  atras: "bg-amber-500",
  sem_meta: "bg-muted-foreground/40",
} as const;
const ROTULO = { batida: "Meta batida", no_ritmo: "No ritmo", atras: "Atrás do ritmo", sem_meta: "Sem meta" } as const;

function Indicador({
  titulo,
  realizado,
  meta,
  decorrido,
  formatar = (n: number) => String(n),
  extra,
}: {
  titulo: string;
  realizado: number;
  meta: number | null;
  decorrido: number;
  formatar?: (n: number) => string;
  extra?: string;
}) {
  const situacao = ritmo(realizado, meta, decorrido);
  const pct = meta ? Math.min(100, Math.round((realizado / meta) * 100)) : 0;
  return (
    <div className="min-w-0" title={ROTULO[situacao]}>
      <p className="text-[11px] text-text-muted">{titulo}</p>
      <p className="text-sm font-medium text-text tabular-nums">
        {formatar(realizado)}
        {meta ? <span className="font-normal text-text-muted"> / {formatar(meta)}</span> : null}
      </p>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={`h-full rounded-full ${COR[situacao]}`} style={{ width: `${meta ? pct : 0}%` }} />
      </div>
      {extra ? <p className="mt-0.5 text-[11px] text-text-muted">{extra}</p> : null}
    </div>
  );
}

export function TabelaDeMetas({
  inicio,
  decorrido,
  linhas,
  podeEditar,
}: {
  inicio: string;
  decorrido: number;
  linhas: Linha[];
  podeEditar: boolean;
}) {
  if (linhas.length === 0) {
    return <p className="text-sm text-text-muted">Ninguém na equipe ainda.</p>;
  }
  const total = linhas.reduce(
    (s, l) => ({
      mrr: s.mrr + l.desempenho.mrrGanhoCents,
      metaMrr: s.metaMrr + (l.meta?.target_won_mrr_cents ?? 0),
      previsao: s.previsao + l.desempenho.previsaoMrrCents,
    }),
    { mrr: 0, metaMrr: 0, previsao: 0 },
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Resumo titulo="Mensalidade ganha (time)" valor={brl(total.mrr)} detalhe={total.metaMrr ? `meta ${brl(total.metaMrr)}` : "sem meta"} />
        <Resumo titulo="Previsão do trimestre" valor={brl(total.previsao)} detalhe="ganho + pipeline ponderado" />
        <Resumo
          titulo="Atingimento"
          valor={total.metaMrr ? `${Math.round((total.mrr / total.metaMrr) * 100)}%` : "—"}
          detalhe={total.metaMrr ? `previsão: ${Math.round((total.previsao / total.metaMrr) * 100)}%` : "defina as metas abaixo"}
        />
      </div>
      <ul className="flex flex-col gap-3">
        {linhas.map((l) => (
          <LinhaDaPessoa key={l.pessoa.id} linha={l} inicio={inicio} decorrido={decorrido} podeEditar={podeEditar} />
        ))}
      </ul>
    </div>
  );
}

function Resumo({ titulo, valor, detalhe }: { titulo: string; valor: string; detalhe: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <p className="text-xs text-text-muted">{titulo}</p>
      <p className="mt-1 text-xl font-semibold text-text tabular-nums">{valor}</p>
      <p className="text-xs text-text-muted">{detalhe}</p>
    </div>
  );
}

function LinhaDaPessoa({
  linha: { pessoa, desempenho: d, meta },
  inicio,
  decorrido,
  podeEditar,
}: {
  linha: Linha;
  inicio: string;
  decorrido: number;
  podeEditar: boolean;
}) {
  const router = useRouter();
  const [editando, setEditando] = React.useState(false);
  const [salvando, setSalvando] = React.useState(false);

  async function salvar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const numero = (k: string) => {
      const v = String(f.get(k) ?? "").replace(/\./g, "").replace(",", ".").trim();
      return v === "" ? null : Math.max(0, Math.round(Number(v)));
    };
    const mrr = numero("mrr");
    setSalvando(true);
    try {
      const r = await fetch("/api/v1/metas", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_id: pessoa.id,
          quarter_start: inicio,
          target_won_mrr_cents: mrr === null ? null : mrr * 100,
          target_won_deals: numero("ganhos"),
          target_meetings: numero("reunioes"),
          target_proposals: numero("propostas"),
        }),
      });
      const j = (await r.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!r.ok) throw new Error(j?.error?.message ?? "Não foi possível salvar.");
      toast.success("Meta salva.");
      setEditando(false);
      router.refresh();
    } catch (erro) {
      toast.error(erro instanceof Error ? erro.message : "Não foi possível salvar.");
    } finally {
      setSalvando(false);
    }
  }

  const entrada = "w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm tabular-nums";

  return (
    <li className="rounded-lg border border-border bg-surface p-4" data-testid="meta-da-pessoa">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="font-medium text-text">{pessoa.nome}</p>
        {podeEditar && !editando ? (
          <button
            type="button"
            onClick={() => setEditando(true)}
            className="text-xs text-text-muted underline-offset-2 hover:text-text hover:underline"
          >
            {meta ? "Editar meta" : "Definir meta"}
          </button>
        ) : null}
      </div>
      {editando ? (
        <form onSubmit={salvar} className="grid gap-3 sm:grid-cols-5 sm:items-end">
          <label className="text-xs text-text-muted">
            Mensalidade ganha (R$)
            <input name="mrr" inputMode="numeric" defaultValue={meta?.target_won_mrr_cents != null ? meta.target_won_mrr_cents / 100 : ""} className={entrada} />
          </label>
          <label className="text-xs text-text-muted">
            Negócios ganhos
            <input name="ganhos" inputMode="numeric" defaultValue={meta?.target_won_deals ?? ""} className={entrada} />
          </label>
          <label className="text-xs text-text-muted">
            Reuniões
            <input name="reunioes" inputMode="numeric" defaultValue={meta?.target_meetings ?? ""} className={entrada} />
          </label>
          <label className="text-xs text-text-muted">
            Propostas
            <input name="propostas" inputMode="numeric" defaultValue={meta?.target_proposals ?? ""} className={entrada} />
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={salvando} className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50">
              {salvando ? "Salvando…" : "Salvar"}
            </button>
            <button type="button" onClick={() => setEditando(false)} className="text-xs text-text-muted hover:text-text">
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          <Indicador
            titulo="Mensalidade ganha"
            realizado={d.mrrGanhoCents}
            meta={meta?.target_won_mrr_cents ?? null}
            decorrido={decorrido}
            formatar={brl}
            extra={`previsão ${brl(d.previsaoMrrCents)}`}
          />
          <Indicador titulo="Negócios ganhos" realizado={d.ganhos} meta={meta?.target_won_deals ?? null} decorrido={decorrido} />
          <Indicador titulo="Reuniões" realizado={d.reunioes} meta={meta?.target_meetings ?? null} decorrido={decorrido} />
          <Indicador titulo="Propostas" realizado={d.propostas} meta={meta?.target_proposals ?? null} decorrido={decorrido} />
          <div>
            <p className="text-[11px] text-text-muted">Follow-ups</p>
            <p className="text-sm font-medium text-text tabular-nums">{d.followups}</p>
            <p className="mt-0.5 text-[11px] text-text-muted">e-mails, ligações e mensagens</p>
          </div>
        </div>
      )}
    </li>
  );
}

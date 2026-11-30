import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { equipeDaOrganizacao } from "@/lib/empresas/equipe";
import {
  calcularDesempenho,
  ehInicioDeTrimestre,
  fracaoDecorrida,
  inicioDoTrimestre,
  rotuloDoTrimestre,
  trimestreSeguinte,
  type MetaDaPessoa,
} from "@/lib/empresas/metas";
import { createClient } from "@/lib/supabase/server";
import { TabelaDeMetas } from "./TabelaDeMetas";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Metas" };

async function horarioDaConsulta(): Promise<number> {
  return Date.now();
}

/**
 * METAS E DESEMPENHO — a meta do trimestre de cada pessoa do comercial contra
 * o realizado (calculado dos negócios, atividades e propostas) e a previsão
 * (ganho + pipeline ponderado).
 */
export default async function MetasPage({ searchParams }: { searchParams: Promise<{ tri?: string }> }) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const agora = await horarioDaConsulta();
  const pedido = (await searchParams).tri;
  const inicio = pedido && ehInicioDeTrimestre(pedido) ? pedido : inicioDoTrimestre(new Date(agora - 3 * 3_600_000));
  const fim = trimestreSeguinte(inicio, 1);

  const supabase = await createClient();
  const org = activeOrg.orgId;
  const [equipe, negocios, etapas, atividades, propostas, metas] = await Promise.all([
    equipeDaOrganizacao(org),
    supabase
      .from("crm_leads")
      .select("owner_user_id,status,closed_at,stage_id,proposal_monthly_cents,value_cents")
      .eq("organization_id", org)
      .limit(10000),
    supabase.from("crm_stages").select("id,win_probability").eq("organization_id", org).limit(500),
    supabase
      .from("customer_account_activities")
      .select("performed_by_user_id,channel,performed_at")
      .eq("organization_id", org)
      .gte("performed_at", `${inicio}T03:00:00Z`)
      .lt("performed_at", `${fim}T03:00:00Z`)
      .limit(10000),
    supabase
      .from("commercial_proposals")
      .select("created_by,issue_date,status")
      .eq("organization_id", org)
      .gte("issue_date", inicio)
      .lt("issue_date", fim)
      .limit(5000),
    supabase
      .from("sales_goals")
      .select("user_id,target_won_mrr_cents,target_won_deals,target_meetings,target_proposals")
      .eq("organization_id", org)
      .eq("quarter_start", inicio),
  ]);

  const comerciais = equipe.filter((p) => p.areas.includes("comercial"));
  const pessoas = (comerciais.length ? comerciais : equipe.filter((p) => p.papel !== "viewer")).map((p) => ({
    id: p.id,
    nome: p.nome,
  }));
  const desempenho = calcularDesempenho({
    pessoas: pessoas.map((p) => p.id),
    negocios: (negocios.data ?? []) as never[],
    chancePorEtapa: new Map(
      ((etapas.data ?? []) as { id: string; win_probability: number | null }[]).map((e) => [e.id, e.win_probability]),
    ),
    atividades: (atividades.data ?? []) as never[],
    propostas: (propostas.data ?? []) as never[],
    inicio,
  });
  const metaDe = new Map(((metas.data ?? []) as MetaDaPessoa[]).map((m) => [m.user_id, m]));
  const decorrido = fracaoDecorrida(inicio, agora);
  const atual = inicioDoTrimestre(new Date(agora - 3 * 3_600_000));

  return (
    <div className="flex h-full flex-col gap-5 p-6" data-testid="metas">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Metas e desempenho</h1>
          <p className="text-sm text-muted-foreground">
            Meta do trimestre de cada pessoa do comercial, o realizado até agora e a previsão com o pipeline ponderado.
          </p>
        </div>
        <nav className="flex items-center gap-2 text-sm" aria-label="Trimestre">
          <Link href={`/app/metas?tri=${trimestreSeguinte(inicio, -1)}`} className="rounded-md border border-border px-2 py-1 text-text-muted hover:text-text">
            ←
          </Link>
          <span className="min-w-44 text-center font-medium text-text">{rotuloDoTrimestre(inicio)}</span>
          <Link href={`/app/metas?tri=${trimestreSeguinte(inicio, 1)}`} className="rounded-md border border-border px-2 py-1 text-text-muted hover:text-text">
            →
          </Link>
          {inicio !== atual ? (
            <Link href="/app/metas" className="text-xs text-text-muted underline-offset-2 hover:underline">
              Trimestre atual
            </Link>
          ) : null}
        </nav>
      </header>

      <p className="text-xs text-text-muted">
        {decorrido >= 1
          ? "Trimestre encerrado."
          : decorrido <= 0
            ? "Trimestre ainda não começou."
            : `${Math.round(decorrido * 100)}% do trimestre já passou — "no ritmo" compara o realizado com essa fração da meta.`}
        {comerciais.length === 0 ? " Ninguém está marcado na área Comercial (Equipe › Áreas); mostrando toda a equipe." : ""}
      </p>

      <TabelaDeMetas
        inicio={inicio}
        decorrido={decorrido}
        linhas={pessoas.map((p) => ({
          pessoa: p,
          desempenho: desempenho.find((d) => d.user_id === p.id)!,
          meta: metaDe.get(p.id) ?? null,
        }))}
        podeEditar={ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager}
      />
    </div>
  );
}

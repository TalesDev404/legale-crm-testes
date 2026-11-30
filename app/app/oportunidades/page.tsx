import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { carregarRadar } from "@/lib/empresas/dados-do-radar";
import { equipeDaOrganizacao } from "@/lib/empresas/equipe";
import { REGRAS_DO_RADAR, ROTULO_DO_SINAL, TIPOS_DE_SINAL, type TipoDeSinal } from "@/lib/empresas/radar";
import { createClient } from "@/lib/supabase/server";
import { ListaDoRadar } from "./ListaDoRadar";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Oportunidades" };

async function horarioDaConsulta(): Promise<number> {
  return Date.now();
}

const EXPLICACAO: Record<TipoDeSinal, string> = {
  renovacao: `Cliente com renovação nos próximos ${REGRAS_DO_RADAR.renovacaoEmDias} dias e sem negócio de renovação aberto.`,
  cliente_esfriando: `Saúde baixa e ${REGRAS_DO_RADAR.esfriandoSemContatoDias}+ dias sem contato, sem tarefa marcada.`,
  modulo_dos_parecidos: `Módulo que ao menos ${Math.round(REGRAS_DO_RADAR.moduloFracaoMinima * 100)}% dos clientes do mesmo tipo usam.`,
  proposta_sem_resposta: `Proposta enviada há ${REGRAS_DO_RADAR.propostaSemRespostaDias}+ dias, sem resposta e sem follow-up marcado.`,
  negocio_parado: "Negócio aberto além do prazo da etapa e sem tarefa marcada.",
};

/**
 * RADAR DE OPORTUNIDADES — o que merece ação hoje, calculado a partir das
 * empresas, propostas e negócios. Cada alerta tem um botão que resolve (cria a
 * tarefa ou o negócio já ligado à empresa) e um "dispensar", que o tira da
 * lista por 30 dias ou de vez.
 */
export default async function OportunidadesPage({
  searchParams,
}: {
  searchParams: Promise<{ tipo?: string; meus?: string }>;
}) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const params = await searchParams;
  const filtroTipo = TIPOS_DE_SINAL.find((t) => t === params.tipo) ?? null;
  const soMeus = params.meus === "1";

  const supabase = await createClient();
  const agora = await horarioDaConsulta();
  const [todos, equipe] = await Promise.all([
    carregarRadar(supabase, activeOrg.orgId, agora),
    equipeDaOrganizacao(activeOrg.orgId),
  ]);
  const nomeDe = Object.fromEntries(equipe.map((p) => [p.id, p.nome]));
  const doUsuario = soMeus ? todos.filter((s) => s.responsavelId === user.id) : todos;
  const visiveis = filtroTipo ? doUsuario.filter((s) => s.tipo === filtroTipo) : doUsuario;
  const contagem = Object.fromEntries(TIPOS_DE_SINAL.map((t) => [t, doUsuario.filter((s) => s.tipo === t).length]));
  const podeAgir = ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent;

  const link = (tipo: TipoDeSinal | null, meus = soMeus) => {
    const q = new URLSearchParams();
    if (tipo) q.set("tipo", tipo);
    if (meus) q.set("meus", "1");
    const s = q.toString();
    return s ? `/app/oportunidades?${s}` : "/app/oportunidades";
  };
  const chip = (ativo: boolean) =>
    `rounded-full border px-3 py-1 text-xs ${ativo ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface text-text-muted hover:text-text"}`;

  return (
    <div className="flex h-full flex-col gap-5 p-6" data-testid="radar-de-oportunidades">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Oportunidades</h1>
          <p className="text-sm text-muted-foreground">
            O que merece ação hoje: renovações, clientes esfriando, upsell e propostas e negócios parados.
          </p>
        </div>
        <Link href="/app/rotinas" className="text-sm text-text-muted underline-offset-2 hover:text-text hover:underline">
          Rotinas automáticas →
        </Link>
      </header>

      <nav className="flex flex-wrap gap-2" aria-label="Filtrar por tipo">
        <Link href={link(null)} className={chip(!filtroTipo)}>
          Todos ({doUsuario.length})
        </Link>
        {TIPOS_DE_SINAL.map((t) => (
          <Link key={t} href={link(t)} className={chip(filtroTipo === t)} title={EXPLICACAO[t]}>
            {ROTULO_DO_SINAL[t]} ({contagem[t]})
          </Link>
        ))}
        <span className="mx-1 w-px bg-border" aria-hidden />
        <Link href={link(filtroTipo, !soMeus)} className={chip(soMeus)}>
          Só os meus
        </Link>
      </nav>

      {filtroTipo ? <p className="text-xs text-text-muted">{EXPLICACAO[filtroTipo]}</p> : null}

      <ListaDoRadar
        sinais={visiveis.map((s) => ({ ...s, responsavelNome: s.responsavelId ? (nomeDe[s.responsavelId] ?? null) : null }))}
        podeAgir={podeAgir}
      />
    </div>
  );
}

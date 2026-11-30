import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { CODIGOS_DAS_ROTINAS, DESCRICAO_DAS_ROTINAS } from "@/lib/empresas/rotinas";
import { lerConfiguracaoDaOrg } from "@/lib/empresas/rotinas-servidor";
import { createAdminClient } from "@/lib/supabase/admin";
import { PainelDasRotinas } from "./PainelDasRotinas";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Rotinas automáticas" };

/**
 * ROTINAS AUTOMÁTICAS — o que o CRM faz sozinho. Cada regra liga e desliga
 * aqui; o agendamento roda de hora em hora, e "Rodar agora" executa na hora.
 */
export default async function RotinasPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const config = await lerConfiguracaoDaOrg(createAdminClient(), activeOrg.orgId);
  const podeEditar = ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;

  return (
    <div className="flex h-full max-w-4xl flex-col gap-5 p-6" data-testid="rotinas-automaticas">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Rotinas automáticas</h1>
          <p className="text-sm text-muted-foreground">
            O que o CRM faz sozinho: cobra proposta, destrava negócio, abre implantação e renovação. Roda de hora em
            hora; nada é duplicado se rodar de novo.
          </p>
        </div>
        <Link
          href="/app/oportunidades"
          className="text-sm text-text-muted underline-offset-2 hover:text-text hover:underline"
        >
          ← Oportunidades
        </Link>
      </header>

      <PainelDasRotinas
        rotinas={CODIGOS_DAS_ROTINAS.map((codigo) => ({
          codigo,
          ...DESCRICAO_DAS_ROTINAS[codigo],
          ...config.regras[codigo],
          ultima: config.ultimaExecucao?.resultado[codigo] ?? null,
        }))}
        ultimaExecucao={config.ultimaExecucao ? { em: config.ultimaExecucao.em, origem: config.ultimaExecucao.origem } : null}
        podeEditar={podeEditar}
      />
    </div>
  );
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { FormularioDoSite } from "@/components/legale/FormularioDoSite";
import { orgDoToken } from "@/lib/empresas/captacao-servidor";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Agende uma apresentação", robots: { index: false, follow: false } };

/**
 * Agendamento online da apresentação (sem login). Os horários saem da agenda
 * do responsável pelo tipo de agendamento escolhido na triagem do CRM.
 */
export default async function AgendarPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const org = await orgDoToken(createAdminClient(), token);
  if (!org?.config.agendamentoTipoId) notFound();

  return (
    <main className="min-h-screen bg-background px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight text-text">Agende uma apresentação</h1>
        <p className="mt-1 mb-6 text-sm text-text-muted">
          Escolha o melhor horário e mostramos o sistema funcionando com a realidade do seu escritório.
        </p>
        <FormularioDoSite token={token} modo="agendamento" nomeDaOrganizacao={org.nome} />
      </div>
    </main>
  );
}

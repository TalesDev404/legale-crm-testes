import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { FormularioDoSite } from "@/components/legale/FormularioDoSite";
import { orgDoToken } from "@/lib/empresas/captacao-servidor";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Fale com a gente", robots: { index: false, follow: false } };

/**
 * Formulário público do site (sem login). Pode ser aberto direto ou dentro de
 * um iframe no site; o envio entra na fila de triagem do CRM.
 */
export default async function ContatoPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const org = await orgDoToken(createAdminClient(), token);
  if (!org) notFound();

  return (
    <main className="min-h-screen bg-background px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight text-text">Fale com a gente</h1>
        <p className="mt-1 mb-6 text-sm text-text-muted">
          Conte um pouco sobre o seu escritório e o que você procura. Nossa equipe comercial retorna em breve.
        </p>
        <FormularioDoSite token={token} modo="formulario" nomeDaOrganizacao={org.nome} />
      </div>
    </main>
  );
}

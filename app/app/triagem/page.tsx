import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { lerConfigDaOrg } from "@/lib/empresas/captacao-servidor";
import { equipeDaOrganizacao } from "@/lib/empresas/equipe";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { ConfigDaCaptacao, ListaDaTriagem, type PedidoNaTriagem } from "./TriagemCliente";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Triagem" };

const ABAS = [
  { status: "pendente", rotulo: "Aguardando" },
  { status: "aprovado", rotulo: "Aprovados" },
  { status: "recusado", rotulo: "Recusados" },
] as const;

/**
 * TRIAGEM — os pedidos que chegaram pelo formulário do site, com a nota de
 * aderência e os motivos. Aprovar cria empresa + contato + negócio no funil;
 * recusar pede motivo. Quem agenda pela página pública pula a triagem e
 * aparece direto em "Aprovados".
 */
export default async function TriagemPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const pedido = (await searchParams).status;
  const status = ABAS.find((a) => a.status === pedido)?.status ?? "pendente";

  const supabase = await createClient();
  const admin = createAdminClient();
  const [{ data: linhas }, contagens, equipe, config, { data: tipos }] = await Promise.all([
    supabase
      .from("site_inquiries")
      .select(
        "id,status,source,name,email,phone,company_name,client_kind,team_size,state,city,modules,how_found,referral_name,message,score,score_reasons,suggested_owner_user_id,decided_by_user_id,decided_at,reject_reason,lead_id,account_id,created_at",
      )
      .eq("organization_id", activeOrg.orgId)
      .eq("status", status)
      .order(status === "pendente" ? "score" : "created_at", { ascending: false })
      .limit(200),
    Promise.all(
      ABAS.map(async (a) => {
        const { count } = await supabase
          .from("site_inquiries")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", activeOrg.orgId)
          .eq("status", a.status);
        return [a.status, count ?? 0] as const;
      }),
    ),
    equipeDaOrganizacao(activeOrg.orgId),
    lerConfigDaOrg(admin, activeOrg.orgId),
    admin
      .from("calendar_event_types")
      .select("id,name,default_owner_user_id")
      .eq("organization_id", activeOrg.orgId)
      .eq("is_active", true)
      .order("name"),
  ]);
  const contagem = Object.fromEntries(contagens);

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const protocolo = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const origem = `${protocolo}://${host}`;

  const podeAgir = ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent;
  const podeConfigurar = ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;
  const pessoas = equipe.map((p) => ({ id: p.id, nome: p.nome, comercial: p.areas.includes("comercial") }));

  return (
    <div className="flex h-full flex-col gap-5 p-6" data-testid="triagem">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Triagem</h1>
        <p className="text-sm text-muted-foreground">
          Pedidos do formulário do site, com nota de aderência. Aprove para virar negócio no funil, ou recuse com motivo.
        </p>
      </header>

      <ConfigDaCaptacao
        origem={origem}
        token={config.token}
        tipoId={config.agendamentoTipoId}
        tipos={(tipos ?? []) as { id: string; name: string; default_owner_user_id: string | null }[]}
        podeConfigurar={podeConfigurar}
      />

      <nav className="flex gap-2" aria-label="Situação">
        {ABAS.map((a) => (
          <Link
            key={a.status}
            href={a.status === "pendente" ? "/app/triagem" : `/app/triagem?status=${a.status}`}
            className={`rounded-full border px-3 py-1 text-xs ${a.status === status ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface text-text-muted hover:text-text"}`}
          >
            {a.rotulo} ({contagem[a.status] ?? 0})
          </Link>
        ))}
      </nav>

      <ListaDaTriagem pedidos={(linhas ?? []) as unknown as PedidoNaTriagem[]} pessoas={pessoas} podeAgir={podeAgir} />
    </div>
  );
}

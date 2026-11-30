import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { materializarPedido, type DadosDoPedido } from "@/lib/empresas/captacao-servidor";
import { equipeDaOrganizacao } from "@/lib/empresas/equipe";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const corpo = z.discriminatedUnion("decisao", [
  z.object({ decisao: z.literal("aprovar"), owner_user_id: z.string().uuid().nullable().optional() }),
  z.object({ decisao: z.literal("recusar"), motivo: z.string().trim().min(3).max(500) }),
]);

/**
 * POST /api/v1/triagem/[id] — decide um pedido do site.
 *
 * Aprovar cria (ou reaproveita) empresa + contato e abre o negócio no funil,
 * com o responsável escolhido. Recusar exige motivo. Só pedido PENDENTE é
 * decidido: a atualização filtra `status = 'pendente'`, então duas pessoas
 * decidindo ao mesmo tempo não aprovam duas vezes.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "site_inquiries" });
  if (!authz.ok) return authz.response;
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return fail("not_found", "Pedido não encontrado.", 404, { requestId });

  const parsed = corpo.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Decisão inválida.", 422, { requestId });

  const org = authz.org.orgId;
  const supabase = await createClient();
  const { data: pedido } = await supabase
    .from("site_inquiries")
    .select(
      "id,status,name,email,phone,company_name,client_kind,team_size,state,city,modules,how_found,referral_name,message,suggested_owner_user_id",
    )
    .eq("organization_id", org)
    .eq("id", id)
    .maybeSingle();
  if (!pedido) return fail("not_found", "Pedido não encontrado.", 404, { requestId });
  if (pedido.status !== "pendente") return fail("conflict", "Este pedido já foi decidido.", 409, { requestId });

  const agora = new Date().toISOString();

  if (parsed.data.decisao === "recusar") {
    const { data: atualizado } = await supabase
      .from("site_inquiries")
      .update({ status: "recusado", reject_reason: parsed.data.motivo, decided_by_user_id: authz.user.id, decided_at: agora })
      .eq("organization_id", org)
      .eq("id", id)
      .eq("status", "pendente")
      .select("id");
    if (!atualizado?.length) return fail("conflict", "Este pedido já foi decidido.", 409, { requestId });
    await audit({
      organizationId: org,
      actorUserId: authz.user.id,
      action: "site_inquiry.rejected",
      resourceType: "site_inquiries",
      resourceId: id,
      requestId,
      metadata: { motivo: parsed.data.motivo },
    });
    return ok({ id, status: "recusado" }, { requestId });
  }

  const dono = parsed.data.owner_user_id ?? (pedido.suggested_owner_user_id as string | null) ?? authz.user.id;
  const equipe = await equipeDaOrganizacao(org);
  if (!equipe.some((p) => p.id === dono)) {
    return fail("validation_failed", "O responsável escolhido não é da equipe.", 422, { requestId });
  }

  // Marca o pedido ANTES de criar a ficha: se outra pessoa aprovou no mesmo
  // instante, só uma passa por aqui.
  const { data: reservado } = await supabase
    .from("site_inquiries")
    .update({ status: "aprovado", decided_by_user_id: authz.user.id, decided_at: agora })
    .eq("organization_id", org)
    .eq("id", id)
    .eq("status", "pendente")
    .select("id");
  if (!reservado?.length) return fail("conflict", "Este pedido já foi decidido.", 409, { requestId });

  try {
    const criado = await materializarPedido(supabase, org, pedido as unknown as DadosDoPedido, {
      ownerUserId: dono,
      criadoPor: authz.user.id,
      origem: "Site",
    });
    await supabase
      .from("site_inquiries")
      .update({ lead_id: criado.leadId, account_id: criado.accountId })
      .eq("organization_id", org)
      .eq("id", id);
    await audit({
      organizationId: org,
      actorUserId: authz.user.id,
      action: "site_inquiry.approved",
      resourceType: "site_inquiries",
      resourceId: id,
      requestId,
      metadata: { lead_id: criado.leadId, account_id: criado.accountId, owner_user_id: dono },
    });
    return ok({ id, status: "aprovado", lead_id: criado.leadId, account_id: criado.accountId }, { requestId });
  } catch (e) {
    // Desfaz a reserva para o pedido voltar à fila em vez de ficar "aprovado" sem negócio.
    await supabase
      .from("site_inquiries")
      .update({ status: "pendente", decided_by_user_id: null, decided_at: null })
      .eq("organization_id", org)
      .eq("id", id);
    return fail("internal_error", e instanceof Error ? e.message : "Erro ao aprovar.", 500, { requestId });
  }
}

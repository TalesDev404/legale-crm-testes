import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { gravarConfigDaCaptacao, novoToken } from "@/lib/empresas/captacao-servidor";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpo = z.union([
  z.object({ acao: z.literal("gerar_link") }),
  z.object({ acao: z.literal("tipo_de_agendamento"), agendamento_tipo_id: z.string().uuid().nullable() }),
]);

/**
 * PATCH /api/v1/captacao — o link público do formulário/agendamento.
 * "gerar_link" cria ou TROCA o token (o link antigo para de funcionar na hora);
 * "tipo_de_agendamento" escolhe o que a página de agendamento oferece.
 */
export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "legale_captacao" });
  if (!authz.ok) return authz.response;

  const parsed = corpo.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Pedido inválido.", 422, { requestId });

  const org = authz.org.orgId;
  const admin = createAdminClient();

  if (parsed.data.acao === "tipo_de_agendamento" && parsed.data.agendamento_tipo_id) {
    const { data: tipo } = await admin
      .from("calendar_event_types")
      .select("id,default_owner_user_id,is_active")
      .eq("organization_id", org)
      .eq("id", parsed.data.agendamento_tipo_id)
      .maybeSingle();
    if (!tipo) return fail("not_found", "Tipo de agendamento não encontrado.", 404, { requestId });
    if (!(tipo as { default_owner_user_id: string | null }).default_owner_user_id) {
      return fail(
        "validation_failed",
        "Esse tipo de agendamento não tem responsável padrão. Defina um em Configurações › Agenda.",
        422,
        { requestId },
      );
    }
  }

  const dados = parsed.data;
  try {
    const nova = await gravarConfigDaCaptacao(admin, org, (atual) =>
      dados.acao === "gerar_link"
        ? { ...atual, token: novoToken() }
        : { ...atual, agendamentoTipoId: dados.agendamento_tipo_id },
    );
    await audit({
      organizationId: org,
      actorUserId: authz.user.id,
      action: "legale_capture.updated",
      resourceType: "organization",
      resourceId: authz.org.orgId,
      requestId,
      metadata: { acao: dados.acao },
    });
    return ok(nova, { requestId });
  } catch {
    return fail("internal_error", "Erro ao salvar.", 500, { requestId });
  }
}

import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { equipeDaOrganizacao } from "@/lib/empresas/equipe";
import { ehInicioDeTrimestre } from "@/lib/empresas/metas";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const inteiro = z.number().int().min(0).max(1_000_000).nullable();
const corpo = z.object({
  user_id: z.string().uuid(),
  quarter_start: z.string().refine(ehInicioDeTrimestre, "Trimestre inválido"),
  target_won_mrr_cents: z.number().int().min(0).max(1_000_000_000).nullable(),
  target_won_deals: inteiro,
  target_meetings: inteiro,
  target_proposals: inteiro,
});

/** PUT /api/v1/metas — grava a meta do trimestre de uma pessoa. Gestor ou acima. */
export async function PUT(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "sales_goals" });
  if (!authz.ok) return authz.response;

  const parsed = corpo.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", parsed.error.issues[0]?.message ?? "Meta inválida.", 422, { requestId });
  }
  const org = authz.org.orgId;
  const equipe = await equipeDaOrganizacao(org);
  if (!equipe.some((p) => p.id === parsed.data.user_id)) {
    return fail("validation_failed", "A pessoa não é da equipe.", 422, { requestId });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sales_goals")
    .upsert(
      {
        organization_id: org,
        ...parsed.data,
        updated_by_user_id: authz.user.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id,user_id,quarter_start" },
    )
    .select("id")
    .single();
  if (error || !data) return fail("internal_error", "Erro ao salvar a meta.", 500, { requestId });

  await audit({
    organizationId: org,
    actorUserId: authz.user.id,
    action: "sales_goal.updated",
    resourceType: "sales_goals",
    resourceId: data.id,
    requestId,
    metadata: parsed.data,
  });
  return ok({ id: data.id }, { requestId });
}

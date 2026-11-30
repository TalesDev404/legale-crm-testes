import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { alternarRotina, CODIGOS_DAS_ROTINAS } from "@/lib/empresas/rotinas";
import { gravarConfiguracaoDaOrg } from "@/lib/empresas/rotinas-servidor";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpo = z.object({ codigo: z.enum(CODIGOS_DAS_ROTINAS), ativa: z.boolean() });

/** Liga ou desliga uma rotina automática do Legale. Gestor ou acima. */
export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "legale_rotinas" });
  if (!authz.ok) return authz.response;

  const parsed = corpo.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Rotina desconhecida.", 422, { requestId });
  const { codigo, ativa } = parsed.data;

  const org = authz.org.orgId;
  try {
    const nova = await gravarConfiguracaoDaOrg(createAdminClient(), org, (atual) =>
      alternarRotina(atual, codigo, ativa, new Date().toISOString()),
    );
    await audit({
      organizationId: org,
      actorUserId: authz.user.id,
      action: "legale_routines.updated",
      resourceType: "organization",
      resourceId: authz.org.orgId,
      requestId,
      metadata: { codigo, ativa },
    });
    return ok(nova.regras[codigo], { requestId });
  } catch {
    return fail("internal_error", "Erro ao salvar a rotina.", 500, { requestId });
  }
}

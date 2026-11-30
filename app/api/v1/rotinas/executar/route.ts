import { randomUUID } from "node:crypto";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { executarRotinas } from "@/lib/empresas/rotinas";
import { gravarConfiguracaoDaOrg, lerConfiguracaoDaOrg } from "@/lib/empresas/rotinas-servidor";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * "Rodar agora": executa as rotinas ligadas da organização na hora, sem
 * esperar o agendamento. Mesmo código do cron; o ator fica registrado como
 * criador das tarefas e negócios.
 */
export async function POST(): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "legale_rotinas" });
  if (!authz.ok) return authz.response;

  const org = authz.org.orgId;
  const admin = createAdminClient();
  try {
    const config = await lerConfiguracaoDaOrg(admin, org);
    const agora = Date.now();
    const resultado = await executarRotinas(admin, org, config, agora, authz.user.id);
    await gravarConfiguracaoDaOrg(admin, org, (atual) => ({
      ...atual,
      ultimaExecucao: { em: new Date(agora).toISOString(), origem: "manual", resultado },
    }));
    await audit({
      organizationId: org,
      actorUserId: authz.user.id,
      action: "legale_routines.run",
      resourceType: "organization",
      resourceId: authz.org.orgId,
      requestId,
      metadata: { origem: "manual", resultado },
    });
    return ok(resultado, { requestId });
  } catch {
    return fail("internal_error", "Erro ao executar as rotinas.", 500, { requestId });
  }
}

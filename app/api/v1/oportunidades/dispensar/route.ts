import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { TIPOS_DE_SINAL } from "@/lib/empresas/radar";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const corpo = z.object({
  chave: z
    .string()
    .trim()
    .min(3)
    .max(200)
    .refine((c) => (TIPOS_DE_SINAL as readonly string[]).includes(c.split(":")[0] ?? ""), "tipo desconhecido"),
  /** Dias até o alerta voltar; nulo = não mostrar mais. */
  dias: z.number().int().min(1).max(365).nullable(),
});

/** Dispensa um alerta do radar (por um prazo, ou de vez). Repetir atualiza o prazo. */
export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "radar_dismissals" });
  if (!authz.ok) return authz.response;

  const parsed = corpo.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Alerta inválido.", 422, { requestId });
  const { chave, dias } = parsed.data;

  const ate = dias === null ? null : new Date(Date.now() + dias * 86_400_000).toISOString().slice(0, 10);
  const org = authz.org.orgId;
  const supabase = await createClient();
  const { error } = await supabase.from("radar_dismissals").upsert(
    {
      organization_id: org,
      signal_key: chave,
      dismissed_until: ate,
      dismissed_by_user_id: authz.user.id,
      created_at: new Date().toISOString(),
    },
    { onConflict: "organization_id,signal_key" },
  );
  if (error) return fail("internal_error", "Erro ao dispensar o alerta.", 500, { requestId });

  await audit({
    organizationId: org,
    actorUserId: authz.user.id,
    action: "radar.signal_dismissed",
    resourceType: "radar_dismissals",
    resourceId: null,
    requestId,
    metadata: { chave, ate },
  });

  return ok({ chave, ate }, { requestId });
}

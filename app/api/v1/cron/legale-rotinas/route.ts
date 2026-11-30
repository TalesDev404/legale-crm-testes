/**
 * Cron — as rotinas automáticas do Legale (`lib/empresas/rotinas.ts`).
 *
 * Varre só as organizações que têm o bloco `settings.legale_rotinas` (quem
 * nunca abriu a tela de rotinas não tem nada ligado). Para cada uma, executa
 * as regras ligadas e grava o resumo em `ultima_execucao`, que a tela mostra.
 *
 * Audita só quando houve efeito — rodada que não criou nada não é mutação
 * (`tests/unit/cron-audita-so-quando-ha-efeito.test.ts`).
 *
 * Agendada de hora em hora em `docker/scheduler/entrypoint.sh`. Na Vercel, o
 * mesmo caminho entra em `vercel.json` › crons no deploy.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { lerConfiguracao, executarRotinas } from "@/lib/empresas/rotinas";
import { gravarConfiguracaoDaOrg } from "@/lib/empresas/rotinas-servidor";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const ORG_LIMIT = 50;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const auth = req.headers.get("authorization") ?? "";
  const provided = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  const accepted = [env.INTERNAL_CRON_SECRET, env.INTERNAL_SECRET].filter(Boolean);
  if (accepted.length === 0 || !provided || !accepted.includes(provided)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organizations")
    .select("id,settings")
    .not("settings->legale_rotinas", "is", null)
    .limit(ORG_LIMIT);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  let criados = 0;
  const comErro: string[] = [];
  for (const org of (data ?? []) as { id: string; settings: unknown }[]) {
    try {
      const config = lerConfiguracao(org.settings);
      if (!Object.values(config.regras).some((r) => r.ativa)) continue;
      const agora = Date.now();
      const resultado = await executarRotinas(admin, org.id, config, agora, null);
      await gravarConfiguracaoDaOrg(admin, org.id, (atual) => ({
        ...atual,
        ultimaExecucao: { em: new Date(agora).toISOString(), origem: "agendada", resultado },
      }));
      const total = Object.values(resultado).reduce((s, r) => s + (r?.criados ?? 0), 0);
      criados += total;
      if (total > 0) {
        await audit({
          organizationId: org.id,
          actorUserId: null,
          action: "legale_routines.run",
          resourceType: "organization",
          resourceId: org.id,
          requestId,
          metadata: { origem: "agendada", resultado },
        });
      }
    } catch (e) {
      comErro.push(org.id);
      logger.error("[legale-rotinas] org falhou", {
        organizationId: org.id,
        error: e instanceof Error ? e.message : String(e),
        requestId,
      });
    }
  }

  return ok({ organizations: (data ?? []).length, created: criados, orgs_with_error: comErro.length }, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}

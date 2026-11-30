import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { abrirNegocio, criarTarefa, fimDoDiaEmBrasilia, funilPadrao } from "@/lib/empresas/acoes-na-base";
import { carregarRadar } from "@/lib/empresas/dados-do-radar";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { MODULOS_DO_LEGALE } from "@/lib/schemas/empresas";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const corpo = z.object({ chave: z.string().trim().min(3).max(200) });

/**
 * Executa a ação principal de um alerta do radar de oportunidades.
 *
 * O navegador manda só a CHAVE. O servidor recalcula o radar e confere que o
 * alerta ainda existe — se alguém já criou a tarefa ou o negócio em outra aba,
 * a resposta é 409 em vez de duplicar. Título, responsável e vínculos saem do
 * alerta recalculado, nunca do corpo da requisição.
 */
export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "radar" });
  if (!authz.ok) return authz.response;

  const parsed = corpo.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Alerta inválido.", 422, { requestId });

  const org = authz.org.orgId;
  const supabase = await createClient();
  const agora = Date.now();
  const sinal = (await carregarRadar(supabase, org, agora)).find((s) => s.chave === parsed.data.chave);
  if (!sinal) {
    return fail("conflict", "Este alerta não está mais ativo (alguém já agiu sobre ele?).", 409, { requestId });
  }

  let resultado: { tipo: "negocio" | "tarefa"; id: string };
  if (sinal.acao.tipo === "tarefa") {
    const criada = await criarTarefa(supabase, {
      orgId: org,
      titulo: sinal.acao.titulo,
      descricao: `Criada pelo radar de oportunidades: ${sinal.motivo}.`,
      leadId: sinal.leadId,
      propostaId: sinal.propostaId,
      accountId: sinal.empresaId,
      atribuidaA: sinal.responsavelId ?? authz.user.id,
      criadaPor: authz.user.id,
      prioridade: sinal.prioridade === 1 ? "high" : "medium",
      venceEm: fimDoDiaEmBrasilia(agora),
      automationKey: sinal.chave,
    });
    if (!criada.ok) return fail("internal_error", "Erro ao criar a tarefa.", 500, { requestId });
    resultado = { tipo: "tarefa", id: criada.valor.id };
  } else {
    const funil = await funilPadrao(supabase, org);
    if (!funil) return fail("not_found", "Nenhum funil padrão configurado.", 404, { requestId });
    const ehRenovacao = sinal.acao.tipo === "renovacao";
    const modulo = sinal.acao.tipo === "upsell" ? sinal.acao.modulo : null;
    const nomeDoModulo = MODULOS_DO_LEGALE.find((m) => m.codigo === modulo)?.nome ?? modulo;
    const criado = await abrirNegocio(supabase, {
      orgId: org,
      pipelineId: funil.id,
      titulo: ehRenovacao ? `Renovação · ${sinal.empresaNome}` : `Upsell ${nomeDoModulo} · ${sinal.empresaNome}`,
      accountId: sinal.empresaId,
      ownerUserId: sinal.responsavelId ?? authz.user.id,
      source: ehRenovacao ? "renovacao" : "upsell",
      externalId: sinal.chave,
      customFields: ehRenovacao
        ? { tipo_negocio: "renovacao", origem: "Cliente da base (renovação)" }
        : { modulos_interesse: [modulo], origem: "Cliente da base (upsell)" },
      criadoPor: authz.user.id,
    });
    if (!criado.ok) return fail("internal_error", "Erro ao criar o negócio.", 500, { requestId });
    resultado = { tipo: "negocio", id: criado.valor.id };
  }

  await audit({
    organizationId: org,
    actorUserId: authz.user.id,
    action: "radar.action_taken",
    resourceType: resultado.tipo === "tarefa" ? "crm_tasks" : "crm_leads",
    resourceId: resultado.id,
    requestId,
    metadata: { chave: sinal.chave, tipo: sinal.tipo },
  });

  return ok(resultado, { requestId, status: 201 });
}

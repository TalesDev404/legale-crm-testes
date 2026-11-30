/**
 * POST /api/v1/publico/formulario/[token] — o formulário do site do Legale.
 *
 * PÚBLICA (sem login): o token do caminho resolve a organização, nunca o
 * corpo. O pedido NÃO vira negócio aqui: entra na fila de triagem com a nota de
 * aderência, e alguém do comercial aprova ou recusa (`/app/triagem`).
 *
 * Defesas de rota aberta:
 *   - limite por IP + token (10 por 10 minutos);
 *   - armadilha de robô (`site_url`): preenchida, responde 200 e não grava nada
 *     — avisar o robô ensinaria a contornar;
 *   - corpo validado por zod e textos com teto de tamanho.
 * Aceita JSON e form-urlencoded, para o site poder postar sem JavaScript.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { ehRobo, notaDeAderencia, pedidoDoSiteSchema } from "@/lib/empresas/captacao";
import {
  contextoDaCaptacao,
  lerCorpoDoFormulario,
  orgDoToken,
  registrarPedido,
} from "@/lib/empresas/captacao-servidor";
import { ipDoCliente, ipDoClienteParaInet } from "@/lib/http/ip-do-cliente";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }): Promise<Response> {

  const requestId = randomUUID();
  const { token } = await ctx.params;

  const ip = ipDoCliente(req.headers) ?? "sem-ip";
  const limite = await checkRateLimit(`legale_form:${token}:${ip}`, 10, 600);
  if (!limite.allowed) {
    return fail("rate_limited", "Muitos envios em pouco tempo. Tente de novo em alguns minutos.", 429, { requestId });
  }

  const admin = createAdminClient();
  const org = await orgDoToken(admin, token);
  if (!org) return fail("not_found", "Formulário não encontrado.", 404, { requestId });

  const parsed = pedidoDoSiteSchema.safeParse(await lerCorpoDoFormulario(req));
  if (!parsed.success) {
    return fail("validation_failed", parsed.error.issues[0]?.message ?? "Dados inválidos.", 422, { requestId });
  }
  const pedido = parsed.data;
  if (ehRobo(pedido)) return ok({ recebido: true }, { requestId });

  try {
    const contexto = await contextoDaCaptacao(admin, org.orgId);
    const { nota, motivos } = notaDeAderencia(pedido, contexto);
    const { site_url: _armadilha, utm, ...dados } = pedido;
    void _armadilha;
    const id = await registrarPedido(
      admin,
      org.orgId,
      {
        ...dados,
        client_kind: dados.client_kind ?? null,
        team_size: dados.team_size ?? null,
        state: dados.state ?? null,
        how_found: dados.how_found ?? null,
      },
      {
        source: "formulario",
        status: "pendente",
        nota,
        motivos,
        sugerido: contexto.sugerido,
        utm,
        ip: ipDoClienteParaInet(req.headers),
        userAgent: req.headers.get("user-agent"),
      },
    );
    await audit({
      organizationId: org.orgId,
      actorUserId: null,
      action: "site_inquiry.received",
      resourceType: "site_inquiries",
      resourceId: id,
      requestId,
      metadata: { nota },
    });
    return ok({ recebido: true }, { requestId, status: 201 });
  } catch (e) {
    logger.error("[formulario-publico] falhou", { error: e instanceof Error ? e.message : String(e), requestId });
    return fail("internal_error", "Não foi possível enviar agora. Tente de novo.", 500, { requestId });
  }
}

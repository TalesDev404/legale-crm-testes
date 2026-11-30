/**
 * /api/v1/publico/agendar/[token] — agendamento online da apresentação.
 *
 * PÚBLICA (sem login); o token do caminho resolve a organização.
 *
 * GET  → o tipo de agendamento configurado e os horários livres dos próximos
 *        14 dias, pela MESMA consulta que a agenda interna usa
 *        (`horariosLivresDaOrg`): jornada, folgas, compromissos e agendas
 *        externas conectadas. Devolve instantes ISO; quem exibe formata.
 * POST → marca. Quem marca pela página não "fura a grade": o ator não é
 *        usuário, então o handler da agenda só aceita um horário que a grade
 *        oferece (`podeMarcarForaDaGrade`). Antes de marcar, cria (ou acha)
 *        empresa, contato e negócio — quem pede apresentação já passou da
 *        triagem —, e o laço da agenda move o negócio para a etapa de
 *        apresentação agendada.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { horariosLivresDaOrg } from "@/lib/agenda/consulta";
import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { ehRobo, notaDeAderencia, pedidoDoSiteSchema } from "@/lib/empresas/captacao";
import {
  contextoDaCaptacao,
  lerCorpoDoFormulario,
  materializarPedido,
  orgDoToken,
  registrarPedido,
} from "@/lib/empresas/captacao-servidor";
import { ipDoCliente, ipDoClienteParaInet } from "@/lib/http/ip-do-cliente";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { marcarAgendamentoHandler } from "@/app/api/v1/agenda/agendamentos/_handler";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DIAS_OFERECIDOS = 14;
const DIA_MS = 86_400_000;

type Ctx = { params: Promise<{ token: string }> };

export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const { token } = await ctx.params;
  const admin = createAdminClient();
  const org = await orgDoToken(admin, token);
  if (!org?.config.agendamentoTipoId) return fail("not_found", "Agendamento não disponível.", 404, { requestId });

  const { data: tipo } = await admin
    .from("calendar_event_types")
    .select("id,name,duration_minutes,description,location_kind,is_active")
    .eq("organization_id", org.orgId)
    .eq("id", org.config.agendamentoTipoId)
    .maybeSingle();
  if (!tipo || !(tipo as { is_active: boolean }).is_active) {
    return fail("not_found", "Agendamento não disponível.", 404, { requestId });
  }

  const agora = new Date();
  const consulta = await horariosLivresDaOrg(admin, org.orgId, {
    eventTypeId: org.config.agendamentoTipoId,
    de: agora,
    ate: new Date(agora.getTime() + DIAS_OFERECIDOS * DIA_MS),
    agora,
  });
  if (!consulta.ok) {
    logger.warn("[agendar-publico] consulta recusada", { codigo: consulta.codigo, requestId });
    return ok({ tipo, fuso: "America/Sao_Paulo", horarios: [], aviso: "Sem horários disponíveis no momento." }, { requestId });
  }
  return ok(
    {
      tipo,
      fuso: consulta.fusoDaRegra,
      horarios: consulta.slots.map((s) => s.inicio.toISOString()),
      aviso: consulta.publicouHorarios ? null : "Sem horários publicados no momento.",
    },
    { requestId },
  );
}

const corpoDoAgendamento = pedidoDoSiteSchema.extend({ starts_at: z.string().datetime({ offset: true }) });

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const { token } = await ctx.params;

  const ip = ipDoCliente(req.headers) ?? "sem-ip";
  const limite = await checkRateLimit(`legale_agendar:${token}:${ip}`, 6, 600);
  if (!limite.allowed) {
    return fail("rate_limited", "Muitas tentativas em pouco tempo. Tente de novo em alguns minutos.", 429, { requestId });
  }

  const admin = createAdminClient();
  const org = await orgDoToken(admin, token);
  if (!org?.config.agendamentoTipoId) return fail("not_found", "Agendamento não disponível.", 404, { requestId });

  const parsed = corpoDoAgendamento.safeParse(await lerCorpoDoFormulario(req));
  if (!parsed.success) {
    return fail("validation_failed", parsed.error.issues[0]?.message ?? "Dados inválidos.", 422, { requestId });
  }
  const { starts_at, site_url, utm, ...dados } = parsed.data;
  if (ehRobo({ site_url })) return ok({ agendado: true }, { requestId });

  const { data: tipo } = await admin
    .from("calendar_event_types")
    .select("id,default_owner_user_id")
    .eq("organization_id", org.orgId)
    .eq("id", org.config.agendamentoTipoId)
    .maybeSingle();
  const dono = (tipo as { default_owner_user_id: string | null } | null)?.default_owner_user_id ?? null;
  if (!tipo || !dono) return fail("not_found", "Agendamento não disponível.", 404, { requestId });

  // Confere o horário ANTES de criar empresa/contato/negócio: horário que
  // acabou de ser ocupado não pode deixar uma ficha órfã para trás.
  const inicio = new Date(starts_at);
  const consulta = await horariosLivresDaOrg(admin, org.orgId, {
    eventTypeId: org.config.agendamentoTipoId,
    de: new Date(inicio.getTime() - 60_000),
    ate: new Date(inicio.getTime() + DIA_MS),
    agora: new Date(),
  });
  if (!consulta.ok || !consulta.slots.some((s) => s.inicio.getTime() === inicio.getTime())) {
    return fail("conflict", "Este horário acabou de ser ocupado. Escolha outro.", 409, { requestId });
  }

  const pedido = {
    ...dados,
    client_kind: dados.client_kind ?? null,
    team_size: dados.team_size ?? null,
    state: dados.state ?? null,
    how_found: dados.how_found ?? null,
  };
  try {
    const { accountId, contactId, leadId } = await materializarPedido(admin, org.orgId, pedido, {
      ownerUserId: dono,
      criadoPor: null,
      origem: "Agendamento online",
      // Dia no fuso da jornada (onde o horário foi oferecido), não em UTC.
      dataDaApresentacao: inicio.toLocaleDateString("en-CA", { timeZone: consulta.fusoDaRegra }),
    });

    const marcado = await marcarAgendamentoHandler(
      admin,
      { organization_id: org.orgId, actor: { type: "webhook_source", id: org.orgId }, requestId },
      {
        event_type_id: org.config.agendamentoTipoId,
        starts_at: inicio.toISOString(),
        owner_user_id: dono,
        contact_id: contactId,
        title: `Apresentação do Legale · ${pedido.company_name}`,
        notes: pedido.message ?? undefined,
        guest_email: pedido.email,
      },
    );
    // Quem marcou foi o próprio cliente, pela página pública — é o que a
    // agenda mostra como autor e origem.
    await admin
      .from("calendar_appointments")
      .update({ created_by_kind: "contact", source: "public_page" })
      .eq("organization_id", org.orgId)
      .eq("id", marcado.id as string);

    const contexto = await contextoDaCaptacao(admin, org.orgId);
    const { nota, motivos } = notaDeAderencia(pedido, contexto);
    const pedidoId = await registrarPedido(admin, org.orgId, pedido, {
      source: "agendamento",
      status: "aprovado",
      nota,
      motivos,
      sugerido: dono,
      utm,
      ip: ipDoClienteParaInet(req.headers),
      userAgent: req.headers.get("user-agent"),
      leadId,
      accountId,
    });
    await audit({
      organizationId: org.orgId,
      actorUserId: null,
      action: "site_inquiry.received",
      resourceType: "site_inquiries",
      resourceId: pedidoId,
      requestId,
      metadata: { origem: "agendamento", appointment_id: marcado.id, lead_id: leadId },
    });
    return ok({ agendado: true, inicio: marcado.starts_at, fim: marcado.ends_at }, { requestId, status: 201 });
  } catch (e) {
    if (e instanceof ApiError && e.status === 422) {
      return fail("conflict", "Este horário acabou de ser ocupado. Escolha outro.", 409, { requestId });
    }
    logger.error("[agendar-publico] falhou", { error: e instanceof Error ? e.message : String(e), requestId });
    return fail("internal_error", "Não foi possível agendar agora. Tente de novo.", 500, { requestId });
  }
}

/**
 * As escritas que o radar, o mapa de módulos e as rotinas automáticas têm em
 * comum: abrir um negócio na primeira etapa de um funil e criar uma tarefa.
 *
 * Idempotência é da BASE, não de quem chama:
 *   - negócio com `external_id` cai no índice único (organization_id, source,
 *     external_id) — a segunda tentativa devolve o negócio que já existe;
 *   - tarefa com `automation_key` cai no índice único da migration 0320.
 * Duas execuções simultâneas da mesma rotina não duplicam nada.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type Resultado<T> = { ok: true; valor: T; jaExistia: boolean } | { ok: false; erro: string };

const VIOLACAO_DE_UNICIDADE = "23505";

export async function funilPadrao(db: SupabaseClient, orgId: string): Promise<{ id: string } | null> {
  const { data } = await db
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", orgId)
    .eq("is_default", true)
    .eq("is_archived", false)
    .maybeSingle();
  return (data as { id: string } | null) ?? null;
}

export async function funilPorSlug(db: SupabaseClient, orgId: string, slug: string): Promise<{ id: string } | null> {
  const { data } = await db
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", orgId)
    .eq("slug", slug)
    .eq("is_archived", false)
    .maybeSingle();
  return (data as { id: string } | null) ?? null;
}

async function primeiraEtapaAberta(db: SupabaseClient, orgId: string, pipelineId: string): Promise<string | null> {
  const { data } = await db
    .from("crm_stages")
    .select("id")
    .eq("organization_id", orgId)
    .eq("pipeline_id", pipelineId)
    .eq("is_archived", false)
    .eq("is_won", false)
    .eq("is_lost", false)
    .order("position")
    .limit(1)
    .maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

export interface NovoNegocio {
  orgId: string;
  pipelineId: string;
  titulo: string;
  accountId: string | null;
  contactId?: string | null;
  ownerUserId: string | null;
  source: string;
  externalId?: string | null;
  customFields: Record<string, unknown>;
  valueCents?: number | null;
  descricao?: string | null;
  /** Etapa de entrada pelo slug (ex.: `apresentacao_agendada`); sem ela, ou se não existir, a primeira aberta. */
  etapaSlug?: string | null;
  criadoPor: string | null;
}

async function etapaPorSlug(db: SupabaseClient, orgId: string, pipelineId: string, slug: string): Promise<string | null> {
  const { data } = await db
    .from("crm_stages")
    .select("id")
    .eq("organization_id", orgId)
    .eq("pipeline_id", pipelineId)
    .eq("slug", slug)
    .eq("is_archived", false)
    .maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

export async function abrirNegocio(db: SupabaseClient, n: NovoNegocio): Promise<Resultado<{ id: string }>> {
  const etapa =
    (n.etapaSlug ? await etapaPorSlug(db, n.orgId, n.pipelineId, n.etapaSlug) : null) ??
    (await primeiraEtapaAberta(db, n.orgId, n.pipelineId));
  if (!etapa) return { ok: false, erro: "O funil não tem etapa aberta." };

  const { data, error } = await db
    .from("crm_leads")
    .insert({
      organization_id: n.orgId,
      pipeline_id: n.pipelineId,
      stage_id: etapa,
      account_id: n.accountId,
      contact_id: n.contactId ?? null,
      title: n.titulo.slice(0, 200),
      status: "open",
      currency: "BRL",
      value_cents: n.valueCents ?? null,
      description: n.descricao ?? null,
      owner_user_id: n.ownerUserId,
      owner_kind: n.ownerUserId ? "user" : null,
      source: n.source,
      external_id: n.externalId ?? null,
      custom_fields: n.customFields,
      created_by_user_id: n.criadoPor,
    })
    .select("id")
    .single();

  if (error?.code === VIOLACAO_DE_UNICIDADE && n.externalId) {
    const { data: existente } = await db
      .from("crm_leads")
      .select("id")
      .eq("organization_id", n.orgId)
      .eq("source", n.source)
      .eq("external_id", n.externalId)
      .maybeSingle();
    if (existente) return { ok: true, valor: existente as { id: string }, jaExistia: true };
  }
  if (error || !data) return { ok: false, erro: error?.message ?? "Erro ao criar o negócio." };
  return { ok: true, valor: data as { id: string }, jaExistia: false };
}

export interface NovaTarefa {
  orgId: string;
  titulo: string;
  descricao?: string | null;
  leadId?: string | null;
  propostaId?: string | null;
  accountId?: string | null;
  atribuidaA: string | null;
  criadaPor: string | null;
  prioridade?: "low" | "medium" | "high" | "urgent";
  venceEm?: string | null;
  automationKey?: string | null;
}

export async function criarTarefa(db: SupabaseClient, t: NovaTarefa): Promise<Resultado<{ id: string }>> {
  const { data, error } = await db
    .from("crm_tasks")
    .insert({
      organization_id: t.orgId,
      title: t.titulo.slice(0, 255),
      description: t.descricao ?? null,
      lead_id: t.leadId ?? null,
      proposal_id: t.propostaId ?? null,
      account_id: t.accountId ?? null,
      assigned_to: t.atribuidaA,
      created_by: t.criadaPor,
      priority: t.prioridade ?? "medium",
      status: "pending",
      due_date: t.venceEm ?? null,
      automation_key: t.automationKey ?? null,
    })
    .select("id")
    .single();

  if (error?.code === VIOLACAO_DE_UNICIDADE && t.automationKey) {
    const { data: existente } = await db
      .from("crm_tasks")
      .select("id")
      .eq("organization_id", t.orgId)
      .eq("automation_key", t.automationKey)
      .maybeSingle();
    if (existente) return { ok: true, valor: existente as { id: string }, jaExistia: true };
  }
  if (error || !data) return { ok: false, erro: error?.message ?? "Erro ao criar a tarefa." };
  return { ok: true, valor: data as { id: string }, jaExistia: false };
}

/** Fim do dia de hoje no horário de Brasília (23:59), em ISO. */
export function fimDoDiaEmBrasilia(agora: number): string {
  const brasilia = new Date(agora - 3 * 3_600_000);
  const dia = brasilia.toISOString().slice(0, 10);
  return `${dia}T23:59:00-03:00`;
}

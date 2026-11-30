/**
 * O lado de servidor da captação: o link público (token), o contexto da nota
 * e a "materialização" de um pedido em empresa + contato + negócio.
 *
 * O TOKEN É O QUE RESOLVE A ORGANIZAÇÃO nas rotas públicas — fonte confiável
 * do path, nunca do corpo (mesma regra do webhook de captação). Ele vive em
 * `organizations.settings.legale_captacao.token` e pode ser trocado na
 * triagem: trocar invalida o link antigo na hora.
 */
import { randomBytes } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { chaveDoNome } from "@/lib/schemas/empresas";

import { abrirNegocio, funilPadrao } from "./acoes-na-base";
import { responsavelSugerido, telefoneE164, type MotivoDaNota } from "./captacao";

export interface ConfigDaCaptacao {
  token: string | null;
  /** Tipo de agendamento oferecido na página pública (`calendar_event_types.id`). */
  agendamentoTipoId: string | null;
}

export const TOKEN_VALIDO = /^[A-Za-z0-9_-]{16,64}$/;

export function lerConfigDaCaptacao(settings: unknown): ConfigDaCaptacao {
  const bruto = ((settings as Record<string, unknown> | null)?.legale_captacao ?? {}) as Record<string, unknown>;
  const token = typeof bruto.token === "string" && TOKEN_VALIDO.test(bruto.token) ? bruto.token : null;
  const tipo = typeof bruto.agendamento_tipo_id === "string" ? bruto.agendamento_tipo_id : null;
  return { token, agendamentoTipoId: tipo };
}

export function novoToken(): string {
  return randomBytes(18).toString("base64url");
}

export async function lerConfigDaOrg(admin: SupabaseClient, orgId: string): Promise<ConfigDaCaptacao> {
  const { data } = await admin.from("organizations").select("settings").eq("id", orgId).maybeSingle();
  return lerConfigDaCaptacao((data as { settings: unknown } | null)?.settings ?? null);
}

export async function gravarConfigDaCaptacao(
  admin: SupabaseClient,
  orgId: string,
  mudar: (atual: ConfigDaCaptacao) => ConfigDaCaptacao,
): Promise<ConfigDaCaptacao> {
  const { data, error } = await admin.from("organizations").select("settings").eq("id", orgId).maybeSingle();
  if (error) throw new Error(`captacao: ${error.message}`);
  const settings = ((data as { settings: Record<string, unknown> | null } | null)?.settings ?? {}) as Record<
    string,
    unknown
  >;
  const nova = mudar(lerConfigDaCaptacao(settings));
  const { error: erro } = await admin
    .from("organizations")
    .update({
      settings: { ...settings, legale_captacao: { token: nova.token, agendamento_tipo_id: nova.agendamentoTipoId } },
    })
    .eq("id", orgId);
  if (erro) throw new Error(`captacao: ${erro.message}`);
  return nova;
}

/** A organização dona do link público, ou nula (link inválido ou trocado). */
export async function orgDoToken(
  admin: SupabaseClient,
  token: string,
): Promise<{ orgId: string; nome: string; config: ConfigDaCaptacao } | null> {
  if (!TOKEN_VALIDO.test(token)) return null;
  const { data } = await admin
    .from("organizations")
    .select("id,display_name,settings")
    .eq("settings->legale_captacao->>token", token)
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  const linha = data as { id: string; display_name: string | null; settings: unknown };
  const config = lerConfigDaCaptacao(linha.settings);
  if (config.token !== token) return null;
  return { orgId: linha.id, nome: linha.display_name ?? "", config };
}

/** O que a nota e a sugestão de responsável precisam saber da organização. */
export async function contextoDaCaptacao(
  admin: SupabaseClient,
  orgId: string,
): Promise<{ ufsComClientes: Set<string>; sugerido: string | null }> {
  const [clientes, areas, abertos] = await Promise.all([
    admin
      .from("customer_accounts")
      .select("state")
      .eq("organization_id", orgId)
      .in("lifecycle", ["cliente", "onboarding"])
      .not("state", "is", null)
      .limit(2000),
    admin
      .from("organization_member_areas")
      .select("user_id")
      .eq("organization_id", orgId)
      .eq("area", "comercial")
      .order("created_at")
      .limit(50),
    admin.from("crm_leads").select("owner_user_id").eq("organization_id", orgId).eq("status", "open").limit(5000),
  ]);
  const ufsComClientes = new Set(((clientes.data ?? []) as { state: string }[]).map((c) => c.state));
  const contagem = new Map<string, number>();
  for (const l of (abertos.data ?? []) as { owner_user_id: string | null }[]) {
    if (l.owner_user_id) contagem.set(l.owner_user_id, (contagem.get(l.owner_user_id) ?? 0) + 1);
  }
  const comerciais = ((areas.data ?? []) as { user_id: string }[]).map((a) => a.user_id);
  return { ufsComClientes, sugerido: responsavelSugerido(comerciais, contagem) };
}

export interface DadosDoPedido {
  name: string;
  email: string;
  phone: string | null;
  company_name: string;
  client_kind: string | null;
  team_size: string | null;
  state: string | null;
  city: string | null;
  modules: string[];
  how_found: string | null;
  referral_name: string | null;
  message: string | null;
}

export async function registrarPedido(
  admin: SupabaseClient,
  orgId: string,
  pedido: DadosDoPedido,
  extra: {
    source: "formulario" | "agendamento";
    status: "pendente" | "aprovado";
    nota: number;
    motivos: MotivoDaNota[];
    sugerido: string | null;
    utm?: Record<string, string>;
    ip?: string | null;
    userAgent?: string | null;
    leadId?: string | null;
    accountId?: string | null;
  },
): Promise<string> {
  const { data, error } = await admin
    .from("site_inquiries")
    .insert({
      organization_id: orgId,
      status: extra.status,
      source: extra.source,
      ...pedido,
      utm: extra.utm ?? {},
      score: extra.nota,
      score_reasons: extra.motivos,
      suggested_owner_user_id: extra.sugerido,
      remote_ip: extra.ip ?? null,
      user_agent: extra.userAgent?.slice(0, 400) ?? null,
      lead_id: extra.leadId ?? null,
      account_id: extra.accountId ?? null,
      decided_at: extra.status === "aprovado" ? new Date().toISOString() : null,
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(`pedido: ${error?.message ?? "sem retorno"}`);
  return (data as { id: string }).id;
}

/**
 * Transforma um pedido em empresa (prospect) + contato + negócio no funil
 * padrão. Reaproveita a empresa com o mesmo nome normalizado e o contato com o
 * mesmo e-mail — o mesmo escritório pedindo duas vezes não vira duas fichas.
 */
export async function materializarPedido(
  db: SupabaseClient,
  orgId: string,
  pedido: DadosDoPedido,
  opcoes: {
    ownerUserId: string | null;
    criadoPor: string | null;
    origem: "Site" | "Agendamento online";
    /** Data da apresentação já marcada (AAAA-MM-DD): o negócio nasce em "Apresentação agendada". */
    dataDaApresentacao?: string | null;
  },
): Promise<{ accountId: string; contactId: string; leadId: string }> {
  const chave = chaveDoNome(pedido.company_name);
  const { data: existentes } = await db
    .from("customer_accounts")
    .select("id,commercial_owner_user_id")
    .eq("organization_id", orgId)
    .eq("name_key", chave)
    .limit(1);
  let accountId = (existentes?.[0] as { id: string } | undefined)?.id ?? null;
  if (!accountId) {
    const { data, error } = await db
      .from("customer_accounts")
      .insert({
        organization_id: orgId,
        name: pedido.company_name,
        name_key: chave,
        lifecycle: "prospect",
        client_kind: pedido.client_kind,
        state: pedido.state,
        city: pedido.city,
        source: opcoes.origem,
        commercial_owner_user_id: opcoes.ownerUserId,
        created_by_user_id: opcoes.criadoPor,
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(`empresa: ${error?.message ?? "sem retorno"}`);
    accountId = (data as { id: string }).id;
  }

  const { data: contatos } = await db
    .from("contacts")
    .select("id,account_id")
    .eq("organization_id", orgId)
    .eq("email_normalized", pedido.email.trim().toLowerCase())
    .is("is_merged_into", null)
    .limit(1);
  const existente = contatos?.[0] as { id: string; account_id: string | null } | undefined;
  let contactId: string;
  if (existente) {
    contactId = existente.id;
    if (!existente.account_id) {
      await db.from("contacts").update({ account_id: accountId }).eq("organization_id", orgId).eq("id", contactId);
    }
  } else {
    const telefone = telefoneE164(pedido.phone);
    const inserir = async (comTelefone: boolean) =>
      db
        .from("contacts")
        .insert({
          organization_id: orgId,
          name: pedido.name,
          email: pedido.email,
          phone_number: comTelefone ? telefone : null,
          account_id: accountId,
          source: "site",
        })
        .select("id")
        .single();
    let { data, error } = await inserir(!!telefone);
    // Telefone já usado por outro contato: grava sem ele em vez de perder o pedido.
    if (error?.code === "23505" && telefone) ({ data, error } = await inserir(false));
    if (error || !data) throw new Error(`contato: ${error?.message ?? "sem retorno"}`);
    contactId = (data as { id: string }).id;
  }

  const funil = await funilPadrao(db, orgId);
  if (!funil) throw new Error("Nenhum funil padrão configurado.");
  const tamanho = pedido.team_size ? `Time jurídico: ${pedido.team_size} pessoa(s).` : null;
  const negocio = await abrirNegocio(db, {
    orgId,
    pipelineId: funil.id,
    titulo: pedido.company_name,
    accountId,
    contactId,
    ownerUserId: opcoes.ownerUserId,
    source: opcoes.origem === "Site" ? "site" : "agendamento_online",
    etapaSlug: opcoes.dataDaApresentacao ? "apresentacao_agendada" : null,
    customFields: {
      origem: pedido.how_found === "indicacao" ? "Indicação" : opcoes.origem,
      ...(pedido.client_kind ? { tipo_cliente: pedido.client_kind } : {}),
      ...(pedido.modules.length ? { modulos_interesse: pedido.modules } : {}),
      ...(opcoes.dataDaApresentacao ? { data_apresentacao: opcoes.dataDaApresentacao } : {}),
    },
    descricao:
      [tamanho, pedido.referral_name ? `Indicado por: ${pedido.referral_name}.` : null, pedido.message]
        .filter(Boolean)
        .join("\n\n") || null,
    criadoPor: opcoes.criadoPor,
  });
  if (!negocio.ok) throw new Error(`negócio: ${negocio.erro}`);
  return { accountId, contactId, leadId: negocio.valor.id };
}

/** Lê o corpo do formulário público: JSON ou form-urlencoded (site sem JavaScript). */
export async function lerCorpoDoFormulario(req: Request): Promise<Record<string, unknown> | null> {
  const tipo = req.headers.get("content-type") ?? "";
  if (tipo.includes("application/x-www-form-urlencoded") || tipo.includes("multipart/form-data")) {
    const form = await req.formData().catch(() => null);
    if (!form) return null;
    const obj: Record<string, unknown> = {};
    for (const [k, v] of form.entries()) {
      if (typeof v !== "string") continue;
      if (k === "modules") obj.modules = [...((obj.modules as string[]) ?? []), v];
      else obj[k] = v === "" ? null : v;
    }
    return obj;
  }
  return (await req.json().catch(() => null)) as Record<string, unknown> | null;
}


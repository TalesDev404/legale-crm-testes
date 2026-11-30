/**
 * Leitura do que o radar precisa, numa organização. Serve à tela (cliente do
 * usuário, sob RLS) e às rotas/rotinas (cliente admin) — por isso TODA consulta
 * filtra `organization_id` explicitamente, nunca confiando só na RLS.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  calcularRadar,
  type DispensaDoRadar,
  type EmpresaDoRadar,
  type EtapaDoRadar,
  type NegocioDoRadar,
  type PropostaDoRadar,
  type SinalDoRadar,
  type TarefaAbertaDoRadar,
} from "./radar";

export const COLUNAS_DA_EMPRESA_NO_RADAR =
  "id,name,lifecycle,client_kind,follow_up_every_days,next_follow_up_on,contract_signed,pays_legale,renewal_date,health_override,contracted_modules,commercial_owner_user_id,cs_owner_user_id";

export async function carregarRadar(
  db: SupabaseClient,
  orgId: string,
  agora: number,
): Promise<SinalDoRadar[]> {
  const [empresas, atividades, propostas, negocios, etapas, tarefas, dispensas] = await Promise.all([
    db.from("customer_accounts").select(COLUNAS_DA_EMPRESA_NO_RADAR).eq("organization_id", orgId).limit(2000),
    db
      .from("customer_account_activities")
      .select("account_id,performed_at")
      .eq("organization_id", orgId)
      .order("performed_at", { ascending: false })
      .limit(5000),
    db
      .from("commercial_proposals")
      .select("id,client_name,status,issue_date,valid_until,account_id,lead_id,created_by")
      .eq("organization_id", orgId)
      .eq("status", "enviada")
      .limit(2000),
    db
      .from("crm_leads")
      .select("id,title,status,stage_id,account_id,owner_user_id,created_at,stage_changed_at,custom_fields")
      .eq("organization_id", orgId)
      .limit(5000),
    db.from("crm_stages").select("id,name,expected_duration_hours").eq("organization_id", orgId).limit(500),
    db
      .from("crm_tasks")
      .select("lead_id,proposal_id,account_id")
      .eq("organization_id", orgId)
      .in("status", ["pending", "in_progress"])
      .limit(5000),
    db.from("radar_dismissals").select("signal_key,dismissed_until").eq("organization_id", orgId).limit(5000),
  ]);

  const erro = [empresas, atividades, propostas, negocios, etapas, tarefas, dispensas].find((r) => r.error)?.error;
  if (erro) throw new Error(`radar: ${erro.message}`);

  const ultimoContato = new Map<string, string>();
  for (const a of (atividades.data ?? []) as { account_id: string; performed_at: string }[]) {
    if (!ultimoContato.has(a.account_id)) ultimoContato.set(a.account_id, a.performed_at);
  }

  return calcularRadar({
    empresas: (empresas.data ?? []) as unknown as EmpresaDoRadar[],
    ultimoContato,
    propostas: (propostas.data ?? []) as PropostaDoRadar[],
    negocios: (negocios.data ?? []) as NegocioDoRadar[],
    etapas: (etapas.data ?? []) as EtapaDoRadar[],
    tarefasAbertas: (tarefas.data ?? []) as TarefaAbertaDoRadar[],
    dispensas: (dispensas.data ?? []) as DispensaDoRadar[],
    agora,
  });
}

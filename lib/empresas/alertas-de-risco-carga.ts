import type { SupabaseClient } from "@supabase/supabase-js";

import type { SinaisDoNegocio } from "./alertas-de-risco";

/**
 * Carrega, para uma lista de negócios, os sinais que `alertasDoNegocio` usa:
 * tarefas abertas, contatos da empresa e remarcações do fechamento previsto.
 * Três consultas por lote, sempre filtradas pela organização.
 */

const LOTE = 200;

function emLotes<T>(lista: T[]): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < lista.length; i += LOTE) lotes.push(lista.slice(i, i + LOTE));
  return lotes;
}

export async function carregarSinaisDeRisco(
  supabase: SupabaseClient,
  organizationId: string,
  negocios: Array<{ id: string; account_id: string | null }>,
): Promise<{ sinais: Map<string, SinaisDoNegocio>; error: string | null }> {
  const leadIds = negocios.map((n) => n.id);
  const accountIds = [...new Set(negocios.map((n) => n.account_id).filter((a): a is string => !!a))];
  const comTarefa = new Set<string>();
  const contatosPorEmpresa = new Map<string, number>();
  const remarcacoes = new Map<string, number>();

  for (const lote of emLotes(leadIds)) {
    const [tarefas, edicoes] = await Promise.all([
      supabase
        .from("crm_tasks")
        .select("lead_id")
        .eq("organization_id", organizationId)
        .in("status", ["pending", "in_progress"])
        .in("lead_id", lote),
      supabase
        .from("crm_lead_activities")
        .select("lead_id")
        .eq("organization_id", organizationId)
        .eq("type", "lead_edited")
        .contains("payload", { fechamento_remarcado: true })
        .in("lead_id", lote),
    ]);
    if (tarefas.error) return { sinais: new Map(), error: tarefas.error.message };
    if (edicoes.error) return { sinais: new Map(), error: edicoes.error.message };
    for (const t of (tarefas.data ?? []) as Array<{ lead_id: string | null }>) {
      if (t.lead_id) comTarefa.add(t.lead_id);
    }
    for (const e of (edicoes.data ?? []) as Array<{ lead_id: string }>) {
      remarcacoes.set(e.lead_id, (remarcacoes.get(e.lead_id) ?? 0) + 1);
    }
  }

  for (const lote of emLotes(accountIds)) {
    const { data, error } = await supabase
      .from("contacts")
      .select("account_id")
      .eq("organization_id", organizationId)
      // Contato anonimizado (LGPD) ou fundido em outro não é mais uma pessoa
      // com quem falar.
      .eq("is_anonymized", false)
      .is("is_merged_into", null)
      .in("account_id", lote);
    if (error) return { sinais: new Map(), error: error.message };
    for (const c of (data ?? []) as Array<{ account_id: string }>) {
      contatosPorEmpresa.set(c.account_id, (contatosPorEmpresa.get(c.account_id) ?? 0) + 1);
    }
  }

  const sinais = new Map<string, SinaisDoNegocio>();
  for (const n of negocios) {
    sinais.set(n.id, {
      temTarefaAberta: comTarefa.has(n.id),
      contatosNaEmpresa: n.account_id ? (contatosPorEmpresa.get(n.account_id) ?? 0) : null,
      remarcacoes: remarcacoes.get(n.id) ?? 0,
    });
  }
  return { sinais, error: null };
}

/**
 * ROTINAS AUTOMÁTICAS DO LEGALE — o que o CRM faz sozinho, sem alguém lembrar.
 *
 * Quatro regras, cada uma ligada/desligada pela organização em
 * `organizations.settings.legale_rotinas`:
 *
 *   1. proposta_follow_up — proposta enviada há 3 dias sem resposta vira tarefa
 *      de follow-up para o responsável;
 *   2. negocio_parado — negócio aberto além do prazo da etapa, sem tarefa, vira
 *      tarefa "destravar" para o dono;
 *   3. ganho_abre_implantacao — negócio GANHO no comercial vira cliente
 *      (ciclo "implantação") e abre o card no funil de Implantação (CS);
 *   4. renovacao_automatica — cliente com renovação em 90 dias ganha o negócio
 *      de renovação no funil comercial.
 *
 * "DESDE" É O QUE IMPEDE A AVALANCHE. Ligar uma regra grava a data; as regras
 * 1 e 3 só olham para o que aconteceu DEPOIS dela. Sem isso, ligar "ganho abre
 * implantação" criaria implantação para os ganhos importados da planilha (que
 * já foram implantados há meses), e "follow-up" criaria 48 tarefas de propostas
 * de 2025 numa manhã. As regras 2 e 4 valem para o estado atual — é o que elas
 * querem dizer.
 *
 * Idempotência: tarefa por `automation_key`, negócio por `external_id` (ver
 * `acoes-na-base.ts`). Rodar a cada hora, ou duas vezes ao mesmo tempo, não
 * duplica nada.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { abrirNegocio, criarTarefa, fimDoDiaEmBrasilia, funilPadrao, funilPorSlug } from "./acoes-na-base";
import { ehNegocioDeRenovacao, REGRAS_DO_RADAR } from "./radar";

const DIA_MS = 86_400_000;
export const SLUG_DO_FUNIL_DE_IMPLANTACAO = "implantacao-cs";

export const CODIGOS_DAS_ROTINAS = [
  "proposta_follow_up",
  "negocio_parado",
  "ganho_abre_implantacao",
  "renovacao_automatica",
] as const;
export type CodigoDaRotina = (typeof CODIGOS_DAS_ROTINAS)[number];

export const DIAS_PARA_FOLLOW_UP_DA_PROPOSTA = 3;

export const DESCRICAO_DAS_ROTINAS: Record<CodigoDaRotina, { nome: string; faz: string; alcance: string }> = {
  proposta_follow_up: {
    nome: "Follow-up de proposta",
    faz: `Proposta enviada há ${DIAS_PARA_FOLLOW_UP_DA_PROPOSTA} dias sem resposta vira tarefa "Cobrar retorno" para o responsável.`,
    alcance: "Só propostas emitidas depois que a rotina foi ligada.",
  },
  negocio_parado: {
    nome: "Negócio parado",
    faz: "Negócio aberto além do prazo da etapa, sem tarefa marcada, vira tarefa \"Destravar\" para o dono.",
    alcance: "Vale para todos os negócios abertos.",
  },
  ganho_abre_implantacao: {
    nome: "Ganho abre implantação",
    faz: "Negócio ganho no comercial: a empresa vira cliente em implantação e o card entra no funil Implantação (CS).",
    alcance: "Só negócios ganhos depois que a rotina foi ligada.",
  },
  renovacao_automatica: {
    nome: "Renovação automática",
    faz: `Cliente com renovação nos próximos ${REGRAS_DO_RADAR.renovacaoEmDias} dias ganha o negócio de renovação no funil comercial.`,
    alcance: "Vale para todos os clientes com data de renovação preenchida.",
  },
};

export interface EstadoDaRotina {
  ativa: boolean;
  /** Quando foi ligada (ISO). Nula enquanto nunca foi ligada. */
  desde: string | null;
}

export interface ResultadoDaRotina {
  criados: number;
  erros: number;
  /** Até 5 linhas legíveis do que foi feito, para a tela. */
  amostra: string[];
}

export interface ConfiguracaoDasRotinas {
  regras: Record<CodigoDaRotina, EstadoDaRotina>;
  ultimaExecucao: { em: string; origem: "agendada" | "manual"; resultado: Partial<Record<CodigoDaRotina, ResultadoDaRotina>> } | null;
}

/** Lê o bloco de `organizations.settings` sem confiar na forma (jsonb livre). */
export function lerConfiguracao(settings: unknown): ConfiguracaoDasRotinas {
  const bruto = ((settings as Record<string, unknown> | null)?.legale_rotinas ?? {}) as Record<string, unknown>;
  const regrasBrutas = (bruto.regras ?? {}) as Record<string, unknown>;
  const regras = Object.fromEntries(
    CODIGOS_DAS_ROTINAS.map((c) => {
      const r = (regrasBrutas[c] ?? {}) as { ativa?: unknown; desde?: unknown };
      return [c, { ativa: r.ativa === true, desde: typeof r.desde === "string" ? r.desde : null }];
    }),
  ) as Record<CodigoDaRotina, EstadoDaRotina>;
  const ultima = bruto.ultima_execucao as ConfiguracaoDasRotinas["ultimaExecucao"] | undefined;
  return { regras, ultimaExecucao: ultima && typeof ultima.em === "string" ? ultima : null };
}

/** Liga/desliga uma regra. Religar recomeça o "desde" a partir de agora. */
export function alternarRotina(
  config: ConfiguracaoDasRotinas,
  codigo: CodigoDaRotina,
  ativa: boolean,
  agoraIso: string,
): ConfiguracaoDasRotinas {
  const atual = config.regras[codigo];
  if (atual.ativa === ativa) return config;
  return {
    ...config,
    regras: { ...config.regras, [codigo]: { ativa, desde: ativa ? agoraIso : atual.desde } },
  };
}

export function serializarConfiguracao(config: ConfiguracaoDasRotinas): Record<string, unknown> {
  return { regras: config.regras, ultima_execucao: config.ultimaExecucao };
}

function novoResultado(): ResultadoDaRotina {
  return { criados: 0, erros: 0, amostra: [] };
}
function anotar(r: ResultadoDaRotina, texto: string) {
  r.criados += 1;
  if (r.amostra.length < 5) r.amostra.push(texto);
}

function diasDesde(iso: string, agora: number) {
  return Math.floor((agora - Date.parse(iso)) / DIA_MS);
}

/**
 * Executa as regras LIGADAS de uma organização. `db` é o cliente admin (cron)
 * ou o do usuário (botão "rodar agora"); toda consulta filtra a organização.
 */
export async function executarRotinas(
  db: SupabaseClient,
  orgId: string,
  config: ConfiguracaoDasRotinas,
  agora: number,
  atorUserId: string | null,
): Promise<Partial<Record<CodigoDaRotina, ResultadoDaRotina>>> {
  const saida: Partial<Record<CodigoDaRotina, ResultadoDaRotina>> = {};
  const ligada = (c: CodigoDaRotina) => config.regras[c].ativa;
  if (!CODIGOS_DAS_ROTINAS.some(ligada)) return saida;

  const vence = fimDoDiaEmBrasilia(agora);

  const [tarefasAbertas, negocios, etapas] = await Promise.all([
    db
      .from("crm_tasks")
      .select("lead_id,proposal_id")
      .eq("organization_id", orgId)
      .in("status", ["pending", "in_progress"])
      .limit(5000),
    db
      .from("crm_leads")
      .select(
        "id,title,status,pipeline_id,stage_id,account_id,contact_id,owner_user_id,created_at,closed_at,stage_changed_at,custom_fields,proposal_monthly_cents,value_cents",
      )
      .eq("organization_id", orgId)
      .limit(5000),
    db.from("crm_stages").select("id,name,expected_duration_hours,is_won").eq("organization_id", orgId).limit(500),
  ]);
  const tarefas = (tarefasAbertas.data ?? []) as { lead_id: string | null; proposal_id: string | null }[];
  const leadComTarefa = new Set(tarefas.map((t) => t.lead_id).filter(Boolean));
  const propostaComTarefa = new Set(tarefas.map((t) => t.proposal_id).filter(Boolean));
  type Negocio = {
    id: string;
    title: string;
    status: string;
    pipeline_id: string;
    stage_id: string;
    account_id: string | null;
    contact_id: string | null;
    owner_user_id: string | null;
    created_at: string;
    closed_at: string | null;
    stage_changed_at: string | null;
    custom_fields: Record<string, unknown> | null;
    proposal_monthly_cents: number | null;
    value_cents: number | null;
  };
  const leads = (negocios.data ?? []) as Negocio[];
  const etapaPorId = new Map(
    ((etapas.data ?? []) as { id: string; name: string; expected_duration_hours: number | null }[]).map((e) => [e.id, e]),
  );

  // ① Follow-up de proposta ------------------------------------------------------
  if (ligada("proposta_follow_up")) {
    const r = (saida.proposta_follow_up = novoResultado());
    const desde = (config.regras.proposta_follow_up.desde ?? new Date(agora).toISOString()).slice(0, 10);
    const { data } = await db
      .from("commercial_proposals")
      .select("id,client_name,issue_date,account_id,lead_id,created_by")
      .eq("organization_id", orgId)
      .eq("status", "enviada")
      .gte("issue_date", desde)
      .limit(500);
    const leadPorId = new Map(leads.map((l) => [l.id, l]));
    for (const p of (data ?? []) as {
      id: string;
      client_name: string;
      issue_date: string;
      account_id: string | null;
      lead_id: string | null;
      created_by: string | null;
    }[]) {
      if (propostaComTarefa.has(p.id) || diasDesde(p.issue_date, agora) < DIAS_PARA_FOLLOW_UP_DA_PROPOSTA) continue;
      const negocio = p.lead_id ? leadPorId.get(p.lead_id) : undefined;
      if (negocio && negocio.status !== "open") continue;
      const res = await criarTarefa(db, {
        orgId,
        titulo: `Cobrar retorno da proposta · ${p.client_name}`,
        descricao: `Rotina automática: proposta enviada em ${p.issue_date.split("-").reverse().join("/")} e ainda sem resposta.`,
        leadId: p.lead_id,
        propostaId: p.id,
        accountId: p.account_id,
        atribuidaA: negocio?.owner_user_id ?? p.created_by,
        criadaPor: atorUserId,
        prioridade: "high",
        venceEm: vence,
        automationKey: `proposta_sem_resposta:${p.id}`,
      });
      if (!res.ok) r.erros += 1;
      else if (!res.jaExistia) anotar(r, p.client_name);
    }
  }

  // ② Negócio parado -----------------------------------------------------------
  if (ligada("negocio_parado")) {
    const r = (saida.negocio_parado = novoResultado());
    for (const n of leads) {
      if (n.status !== "open" || leadComTarefa.has(n.id)) continue;
      const etapa = etapaPorId.get(n.stage_id);
      if (!etapa?.expected_duration_hours) continue;
      const prazo = Math.ceil(etapa.expected_duration_hours / 24);
      const dias = diasDesde(n.stage_changed_at ?? n.created_at, agora);
      if (dias <= prazo) continue;
      const res = await criarTarefa(db, {
        orgId,
        titulo: `Destravar negócio · ${n.title}`,
        descricao: `Rotina automática: ${dias} dias em "${etapa.name}" (prazo ${prazo}).`,
        leadId: n.id,
        accountId: n.account_id,
        atribuidaA: n.owner_user_id,
        criadaPor: atorUserId,
        prioridade: dias > prazo * 2 ? "high" : "medium",
        venceEm: vence,
        automationKey: `negocio_parado:${n.id}:${n.stage_id}`,
      });
      if (!res.ok) r.erros += 1;
      else if (!res.jaExistia) anotar(r, n.title);
    }
  }

  // ③ Ganho abre implantação ------------------------------------------------------
  if (ligada("ganho_abre_implantacao")) {
    const r = (saida.ganho_abre_implantacao = novoResultado());
    const desde = config.regras.ganho_abre_implantacao.desde ?? new Date(agora).toISOString();
    const [comercial, implantacao] = await Promise.all([
      funilPadrao(db, orgId),
      funilPorSlug(db, orgId, SLUG_DO_FUNIL_DE_IMPLANTACAO),
    ]);
    if (comercial && implantacao) {
      const ganhos = leads.filter(
        (l) =>
          l.pipeline_id === comercial.id &&
          l.status === "won" &&
          !!l.closed_at &&
          Date.parse(l.closed_at) >= Date.parse(desde),
      );
      const contas = [...new Set(ganhos.map((g) => g.account_id).filter(Boolean))] as string[];
      const { data: empresas } = contas.length
        ? await db
            .from("customer_accounts")
            .select("id,name,lifecycle,customer_since,cs_owner_user_id")
            .eq("organization_id", orgId)
            .in("id", contas)
        : { data: [] };
      const empresaPorId = new Map(
        ((empresas ?? []) as {
          id: string;
          name: string;
          lifecycle: string;
          customer_since: string | null;
          cs_owner_user_id: string | null;
        }[]).map((e) => [e.id, e]),
      );
      for (const g of ganhos) {
        const empresa = g.account_id ? empresaPorId.get(g.account_id) : undefined;
        const nome = empresa?.name ?? g.title;
        const res = await abrirNegocio(db, {
          orgId,
          pipelineId: implantacao.id,
          titulo: `Implantação · ${nome}`,
          accountId: g.account_id,
          contactId: g.contact_id,
          ownerUserId: empresa?.cs_owner_user_id ?? g.owner_user_id,
          source: "automacao",
          externalId: `implantacao:${g.id}`,
          valueCents: g.proposal_monthly_cents ?? g.value_cents,
          customFields: { origem: "Negócio ganho no comercial", negocio_comercial_id: g.id },
          criadoPor: atorUserId,
        });
        if (!res.ok) {
          r.erros += 1;
          continue;
        }
        if (res.jaExistia) continue;
        anotar(r, nome);
        if (empresa && empresa.lifecycle === "prospect") {
          await db
            .from("customer_accounts")
            .update({
              lifecycle: "onboarding",
              customer_since: empresa.customer_since ?? (g.closed_at ?? new Date(agora).toISOString()).slice(0, 10),
            })
            .eq("organization_id", orgId)
            .eq("id", empresa.id);
        }
      }
    } else {
      r.erros += 1;
      r.amostra.push(implantacao ? "Nenhum funil padrão configurado" : "Funil de Implantação (CS) não encontrado");
    }
  }

  // ④ Renovação automática ---------------------------------------------------------
  if (ligada("renovacao_automatica")) {
    const r = (saida.renovacao_automatica = novoResultado());
    const funil = await funilPadrao(db, orgId);
    const hoje = new Date(agora).toISOString().slice(0, 10);
    const limite = new Date(agora + REGRAS_DO_RADAR.renovacaoEmDias * DIA_MS).toISOString().slice(0, 10);
    const { data } = await db
      .from("customer_accounts")
      .select("id,name,renewal_date,commercial_owner_user_id,cs_owner_user_id,monthly_revenue_cents")
      .eq("organization_id", orgId)
      .in("lifecycle", ["cliente", "onboarding"])
      .gte("renewal_date", hoje)
      .lte("renewal_date", limite)
      .limit(1000);
    const comRenovacao = new Set(
      leads.filter((l) => l.status === "open" && ehNegocioDeRenovacao(l)).map((l) => l.account_id),
    );
    for (const e of (data ?? []) as {
      id: string;
      name: string;
      renewal_date: string;
      commercial_owner_user_id: string | null;
      cs_owner_user_id: string | null;
      monthly_revenue_cents: number | null;
    }[]) {
      if (!funil || comRenovacao.has(e.id)) continue;
      const res = await abrirNegocio(db, {
        orgId,
        pipelineId: funil.id,
        titulo: `Renovação · ${e.name}`,
        accountId: e.id,
        ownerUserId: e.cs_owner_user_id ?? e.commercial_owner_user_id,
        source: "renovacao",
        externalId: `renovacao:${e.id}:${e.renewal_date.slice(0, 10)}`,
        valueCents: e.monthly_revenue_cents,
        customFields: { tipo_negocio: "renovacao", origem: "Cliente da base (renovação)" },
        criadoPor: atorUserId,
      });
      if (!res.ok) r.erros += 1;
      else if (!res.jaExistia) anotar(r, e.name);
    }
  }

  return saida;
}

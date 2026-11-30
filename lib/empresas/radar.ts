/**
 * Radar de oportunidades do Legale — o "sistema trabalhando por você".
 *
 * Funções PURAS: recebem o que já foi lido do banco e devolvem os alertas. O
 * radar não é guardado; é recalculado a cada abertura, porque o que ele diz
 * ("renova em 40 dias", "sem contato há 75 dias") muda sozinho com o relógio.
 * O único estado guardado é a decisão humana de dispensar (`radar_dismissals`).
 *
 * Todo alerta tem uma CHAVE estável (`<tipo>:<id>[:<detalhe>]`). É ela que a
 * dispensa grava e que a ação usa para recalcular o alerta no servidor — o
 * navegador nunca diz "crie uma tarefa com este título"; diz "aja sobre esta
 * chave", e o servidor confere que o alerta ainda existe.
 */
import { MODULOS_DO_LEGALE, saudeDaEmpresa, type Empresa } from "@/lib/schemas/empresas";

const DIA_MS = 86_400_000;

export const TIPOS_DE_SINAL = [
  "renovacao",
  "cliente_esfriando",
  "modulo_dos_parecidos",
  "proposta_sem_resposta",
  "negocio_parado",
] as const;
export type TipoDeSinal = (typeof TIPOS_DE_SINAL)[number];

export const ROTULO_DO_SINAL: Record<TipoDeSinal, string> = {
  renovacao: "Renovação chegando",
  cliente_esfriando: "Cliente esfriando",
  modulo_dos_parecidos: "Módulo que clientes parecidos usam",
  proposta_sem_resposta: "Proposta sem resposta",
  negocio_parado: "Negócio parado",
};

/** O que o botão principal do alerta faz. */
export type AcaoDoSinal =
  | { tipo: "renovacao" }
  | { tipo: "upsell"; modulo: string }
  | { tipo: "tarefa"; titulo: string };

export interface SinalDoRadar {
  chave: string;
  tipo: TipoDeSinal;
  /** 1 = mais urgente. Ordena a lista. */
  prioridade: 1 | 2 | 3;
  titulo: string;
  motivo: string;
  empresaId: string | null;
  empresaNome: string | null;
  leadId: string | null;
  propostaId: string | null;
  responsavelId: string | null;
  acao: AcaoDoSinal;
  rotuloDaAcao: string;
}

export type EmpresaDoRadar = Pick<
  Empresa,
  | "id"
  | "name"
  | "lifecycle"
  | "client_kind"
  | "follow_up_every_days"
  | "next_follow_up_on"
  | "contract_signed"
  | "pays_legale"
  | "renewal_date"
  | "health_override"
  | "contracted_modules"
  | "commercial_owner_user_id"
  | "cs_owner_user_id"
>;

export interface PropostaDoRadar {
  id: string;
  client_name: string;
  status: string;
  issue_date: string;
  valid_until: string;
  account_id: string | null;
  lead_id: string | null;
  created_by: string | null;
}

export interface NegocioDoRadar {
  id: string;
  title: string;
  status: string;
  stage_id: string;
  account_id: string | null;
  owner_user_id: string | null;
  created_at: string;
  stage_changed_at: string | null;
  custom_fields: Record<string, unknown> | null;
}

export interface EtapaDoRadar {
  id: string;
  name: string;
  expected_duration_hours: number | null;
}

export interface TarefaAbertaDoRadar {
  lead_id: string | null;
  proposal_id: string | null;
  account_id: string | null;
}

export interface DispensaDoRadar {
  signal_key: string;
  dismissed_until: string | null;
}

export interface EntradaDoRadar {
  empresas: EmpresaDoRadar[];
  /** Último contato registrado por empresa (ISO). */
  ultimoContato: Map<string, string>;
  propostas: PropostaDoRadar[];
  negocios: NegocioDoRadar[];
  etapas: EtapaDoRadar[];
  tarefasAbertas: TarefaAbertaDoRadar[];
  dispensas: DispensaDoRadar[];
  agora: number;
}

/** Regras do radar — números à vista para quem quiser mudar. */
export const REGRAS_DO_RADAR = {
  renovacaoEmDias: 90,
  esfriandoSemContatoDias: 60,
  propostaSemRespostaDias: 7,
  /** Propostas mais velhas que isto são histórico, não oportunidade. */
  propostaMaisAntigaDias: 180,
  /** Módulo "dos parecidos": ao menos esta fração dos clientes do mesmo tipo… */
  moduloFracaoMinima: 0.3,
  /** …e ao menos este número absoluto de clientes, para não generalizar de 1. */
  moduloMinimoDeClientes: 3,
} as const;

function diasDesde(iso: string, agora: number): number {
  return Math.floor((agora - Date.parse(iso)) / DIA_MS);
}

function diasAte(dataIso: string, agora: number): number {
  // Datas puras ("2026-12-01") são meia-noite UTC; comparamos por dia.
  const hoje = Math.floor(agora / DIA_MS);
  const alvo = Math.floor(Date.parse(dataIso.slice(0, 10)) / DIA_MS);
  return alvo - hoje;
}

function dataBr(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}

const ehCliente = (e: EmpresaDoRadar) => e.lifecycle === "cliente" || e.lifecycle === "onboarding";

/** Negócio aberto com "renovação" marcada (rotina ou ação do radar). */
export function ehNegocioDeRenovacao(n: Pick<NegocioDoRadar, "custom_fields">): boolean {
  return (n.custom_fields as { tipo_negocio?: unknown } | null)?.tipo_negocio === "renovacao";
}

function modulosEmNegociacao(negocios: NegocioDoRadar[]): Map<string, Set<string>> {
  const porEmpresa = new Map<string, Set<string>>();
  for (const n of negocios) {
    if (n.status !== "open" || !n.account_id) continue;
    const lista = (n.custom_fields as { modulos_interesse?: unknown } | null)?.modulos_interesse;
    if (!Array.isArray(lista)) continue;
    const set = porEmpresa.get(n.account_id) ?? new Set<string>();
    for (const m of lista) if (typeof m === "string") set.add(m);
    porEmpresa.set(n.account_id, set);
  }
  return porEmpresa;
}

export function calcularRadar(entrada: EntradaDoRadar): SinalDoRadar[] {
  const { empresas, ultimoContato, propostas, negocios, etapas, tarefasAbertas, agora } = entrada;
  const R = REGRAS_DO_RADAR;
  const sinais: SinalDoRadar[] = [];
  const nomeDaEmpresa = new Map(empresas.map((e) => [e.id, e.name]));

  const comTarefa = {
    lead: new Set(tarefasAbertas.map((t) => t.lead_id).filter(Boolean) as string[]),
    proposta: new Set(tarefasAbertas.map((t) => t.proposal_id).filter(Boolean) as string[]),
    empresa: new Set(tarefasAbertas.map((t) => t.account_id).filter(Boolean) as string[]),
  };
  const abertos = negocios.filter((n) => n.status === "open");
  const renovacaoAberta = new Set(abertos.filter(ehNegocioDeRenovacao).map((n) => n.account_id).filter(Boolean));
  const emNegociacao = modulosEmNegociacao(negocios);

  // ① Renovação chegando ------------------------------------------------------
  for (const e of empresas) {
    if (!ehCliente(e) || !e.renewal_date || renovacaoAberta.has(e.id)) continue;
    const faltam = diasAte(e.renewal_date, agora);
    if (faltam < -30 || faltam > R.renovacaoEmDias) continue;
    sinais.push({
      chave: `renovacao:${e.id}:${e.renewal_date.slice(0, 10)}`,
      tipo: "renovacao",
      prioridade: faltam <= 30 ? 1 : 2,
      titulo: e.name,
      motivo:
        faltam < 0
          ? `Contrato venceu em ${dataBr(e.renewal_date)} e não há negócio de renovação aberto`
          : `Contrato renova em ${faltam} dia${faltam === 1 ? "" : "s"} (${dataBr(e.renewal_date)})`,
      empresaId: e.id,
      empresaNome: e.name,
      leadId: null,
      propostaId: null,
      responsavelId: e.cs_owner_user_id ?? e.commercial_owner_user_id,
      acao: { tipo: "renovacao" },
      rotuloDaAcao: "Abrir renovação",
    });
  }

  // ② Cliente esfriando: saúde baixa E muito tempo sem contato ----------------
  for (const e of empresas) {
    if (!ehCliente(e) || comTarefa.empresa.has(e.id)) continue;
    const ultimo = ultimoContato.get(e.id) ?? null;
    const saude = saudeDaEmpresa(e, ultimo, new Date(agora));
    if (saude.nivel !== "em_risco" && saude.nivel !== "churn" && (saude.nota ?? 100) >= 50) continue;
    const dias = ultimo ? diasDesde(ultimo, agora) : null;
    if (dias !== null && dias < R.esfriandoSemContatoDias) continue;
    sinais.push({
      chave: `cliente_esfriando:${e.id}`,
      tipo: "cliente_esfriando",
      prioridade: 1,
      titulo: e.name,
      motivo: `Saúde ${saude.nota ?? "—"}/100 e ${dias === null ? "nenhum contato registrado" : `${dias} dias sem contato`}`,
      empresaId: e.id,
      empresaNome: e.name,
      leadId: null,
      propostaId: null,
      responsavelId: e.cs_owner_user_id ?? e.commercial_owner_user_id,
      acao: { tipo: "tarefa", titulo: `Ligar para ${e.name} (cliente esfriando)` },
      rotuloDaAcao: "Criar tarefa de contato",
    });
  }

  // ③ Módulo que clientes parecidos usam ---------------------------------------
  const clientes = empresas.filter(ehCliente);
  const porTipo = new Map<string, EmpresaDoRadar[]>();
  for (const e of clientes) {
    const tipo = e.client_kind ?? "sem_tipo";
    porTipo.set(tipo, [...(porTipo.get(tipo) ?? []), e]);
  }
  for (const [tipo, grupo] of porTipo) {
    for (const modulo of MODULOS_DO_LEGALE) {
      const usam = grupo.filter((e) => e.contracted_modules.includes(modulo.codigo)).length;
      if (usam < R.moduloMinimoDeClientes || usam / grupo.length < R.moduloFracaoMinima) continue;
      const pct = Math.round((usam / grupo.length) * 100);
      const quem = tipo === "escritorio" ? "dos escritórios" : tipo === "departamento_juridico" ? "dos departamentos jurídicos" : "dos clientes";
      for (const e of grupo) {
        if (e.contracted_modules.includes(modulo.codigo)) continue;
        if (emNegociacao.get(e.id)?.has(modulo.codigo)) continue;
        sinais.push({
          chave: `modulo_dos_parecidos:${e.id}:${modulo.codigo}`,
          tipo: "modulo_dos_parecidos",
          prioridade: 3,
          titulo: `${e.name} · ${modulo.nome}`,
          motivo: `${pct}% ${quem} clientes usam ${modulo.nome}; esta empresa ainda não`,
          empresaId: e.id,
          empresaNome: e.name,
          leadId: null,
          propostaId: null,
          responsavelId: e.commercial_owner_user_id,
          acao: { tipo: "upsell", modulo: modulo.codigo },
          rotuloDaAcao: "Criar negócio de upsell",
        });
      }
    }
  }

  // ④ Proposta enviada sem resposta --------------------------------------------
  const negocioPorId = new Map(negocios.map((n) => [n.id, n]));
  for (const p of propostas) {
    if (p.status !== "enviada" || comTarefa.proposta.has(p.id)) continue;
    const dias = diasDesde(p.issue_date, agora);
    if (dias < R.propostaSemRespostaDias || dias > R.propostaMaisAntigaDias) continue;
    const negocio = p.lead_id ? negocioPorId.get(p.lead_id) : undefined;
    if (negocio && negocio.status !== "open") continue;
    const venceu = diasAte(p.valid_until, agora) < 0;
    const empresa = p.account_id ? nomeDaEmpresa.get(p.account_id) ?? null : null;
    sinais.push({
      chave: `proposta_sem_resposta:${p.id}`,
      tipo: "proposta_sem_resposta",
      prioridade: venceu ? 3 : 2,
      titulo: empresa ?? p.client_name,
      motivo: `Enviada há ${dias} dias, sem resposta${venceu ? ` (validade venceu em ${dataBr(p.valid_until)})` : ""}`,
      empresaId: p.account_id,
      empresaNome: empresa ?? p.client_name,
      leadId: p.lead_id,
      propostaId: p.id,
      responsavelId: negocio?.owner_user_id ?? p.created_by,
      acao: { tipo: "tarefa", titulo: `Cobrar retorno da proposta · ${empresa ?? p.client_name}` },
      rotuloDaAcao: "Criar tarefa de follow-up",
    });
  }

  // ⑤ Negócio parado além do prazo da etapa -------------------------------------
  const etapaPorId = new Map(etapas.map((s) => [s.id, s]));
  for (const n of abertos) {
    if (comTarefa.lead.has(n.id)) continue;
    const etapa = etapaPorId.get(n.stage_id);
    if (!etapa?.expected_duration_hours) continue;
    const prazo = Math.ceil(etapa.expected_duration_hours / 24);
    const dias = diasDesde(n.stage_changed_at ?? n.created_at, agora);
    if (dias <= prazo) continue;
    sinais.push({
      chave: `negocio_parado:${n.id}:${n.stage_id}`,
      tipo: "negocio_parado",
      prioridade: dias > prazo * 2 ? 1 : 2,
      titulo: n.title,
      motivo: `${dias} dias em "${etapa.name}" (prazo ${prazo}) e nenhuma tarefa marcada`,
      empresaId: n.account_id,
      empresaNome: n.account_id ? nomeDaEmpresa.get(n.account_id) ?? null : null,
      leadId: n.id,
      propostaId: null,
      responsavelId: n.owner_user_id,
      acao: { tipo: "tarefa", titulo: `Destravar negócio · ${n.title}` },
      rotuloDaAcao: "Criar tarefa",
    });
  }

  return filtrarDispensados(sinais, entrada.dispensas, agora).sort(
    (a, b) => a.prioridade - b.prioridade || a.tipo.localeCompare(b.tipo) || a.titulo.localeCompare(b.titulo, "pt-BR"),
  );
}

export function filtrarDispensados(sinais: SinalDoRadar[], dispensas: DispensaDoRadar[], agora: number): SinalDoRadar[] {
  const ativas = new Set(
    dispensas.filter((d) => d.dismissed_until === null || diasAte(d.dismissed_until, agora) >= 0).map((d) => d.signal_key),
  );
  return sinais.filter((s) => !ativas.has(s.chave));
}

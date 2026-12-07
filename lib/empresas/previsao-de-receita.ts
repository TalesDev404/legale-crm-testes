/**
 * PREVISÃO DE RECEITA POR MÊS — "quanto deve fechar em cada um dos próximos meses".
 *
 * Função pura, como `painel-comercial.ts`: a tela carrega, aqui só se calcula.
 *
 * Cada negócio aberto cai no mês da data em que deve fechar:
 *  - a DATA INFORMADA (`expected_close_date`, o "Fechamento previsto" do card), ou
 *  - sem ela, uma DATA ESTIMADA pelos prazos das etapas: o que falta da etapa
 *    atual mais o prazo de cada etapa aberta seguinte. A estimativa é marcada
 *    como tal na tela — ela existe para a previsão não sair vazia enquanto a
 *    equipe não preenche as datas, não para substituir a data do vendedor.
 *
 * Data informada que já passou com o negócio ainda aberto não é jogada no mês
 * corrente: vai para "data vencida", porque é um negócio que precisa de data
 * nova, e somá-lo ao mês daria uma previsão mais otimista do que o funil diz.
 *
 * Valor = mensalidade (`valorDoNegocio`, a mesma régua do painel) e, à parte,
 * o valor único das propostas (implantação). Ponderado = valor × chance da etapa.
 */

import { valorDoNegocio, type EtapaDoPainel } from "./painel-comercial";

export interface NegocioDaPrevisao {
  id: string;
  title: string;
  status: string;
  stage_id: string;
  account_id: string | null;
  created_at: string;
  closed_at: string | null;
  stage_changed_at: string | null;
  expected_close_date: string | null;
  proposal_monthly_cents: number | null;
  proposal_activation_cents: number | null;
  value_cents: number | null;
}

export interface NegocioPrevisto {
  id: string;
  title: string;
  account_id: string | null;
  etapa: string;
  chance: number;
  /** YYYY-MM-DD */
  data: string;
  estimada: boolean;
  mensalCents: number;
  ponderadoCents: number;
  unicoCents: number;
}

export interface MesDaPrevisao {
  /** YYYY-MM */
  mes: string;
  /** Mensalidade somada dos negócios previstos para o mês, sem ponderar. */
  totalCents: number;
  ponderadoCents: number;
  unicoPonderadoCents: number;
  /** Mensalidade dos negócios GANHOS neste mês (já entrou). */
  ganhoCents: number;
  ganhos: number;
  negocios: NegocioPrevisto[];
}

export interface GrupoForaDosMeses {
  qtd: number;
  totalCents: number;
  ponderadoCents: number;
  negocios: NegocioPrevisto[];
}

export interface PrevisaoDeReceita {
  meses: MesDaPrevisao[];
  /** Previstos para depois do último mês mostrado. */
  depois: GrupoForaDosMeses;
  /** Data informada já passou e o negócio segue aberto. */
  vencidos: GrupoForaDosMeses;
  /** Sem data informada e sem prazo de etapa para estimar. */
  semData: GrupoForaDosMeses;
  /** Quantos dos negócios dos meses têm data estimada, não informada. */
  estimados: number;
}

const DIA_MS = 86_400_000;

/** `YYYY-MM-DD` + n dias, em UTC puro (datas de calendário, sem fuso). */
function somarDias(dia: string, n: number): string {
  return new Date(Date.parse(`${dia}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
}

/** `YYYY-MM` + n meses. */
export function somarMeses(mes: string, n: number): string {
  const [a = 0, m = 1] = mes.split("-").map(Number);
  const total = a * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** Dia de calendário (`YYYY-MM-DD`) de um instante, no fuso de São Paulo. */
export function diaEmSaoPaulo(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

/**
 * Dias que ainda faltam para o negócio fechar, pelos prazos das etapas, ou
 * `null` quando alguma etapa do caminho não tem prazo (não há como estimar).
 */
export function diasRestantesPelasEtapas(
  n: Pick<NegocioDaPrevisao, "stage_id" | "stage_changed_at" | "created_at">,
  etapas: EtapaDoPainel[],
  hoje: string,
): number | null {
  const abertas = etapas
    .filter((e) => !e.is_archived && !e.is_won && !e.is_lost)
    .sort((a, b) => a.position - b.position);
  const i = abertas.findIndex((e) => e.id === n.stage_id);
  if (i < 0) return null;
  const [atual, ...seguintes] = abertas.slice(i);
  if (!atual || [atual, ...seguintes].some((e) => !e.expected_duration_hours)) return null;
  const dias = (e: EtapaDoPainel) => Math.ceil((e.expected_duration_hours as number) / 24);
  const desde = diaEmSaoPaulo(n.stage_changed_at ?? n.created_at);
  const jaNaEtapa = Math.max(0, Math.round((Date.parse(`${hoje}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / DIA_MS));
  const restoDaAtual = Math.max(0, dias(atual) - jaNaEtapa);
  return restoDaAtual + seguintes.reduce((t, e) => t + dias(e), 0);
}

const grupoVazio = (): GrupoForaDosMeses => ({ qtd: 0, totalCents: 0, ponderadoCents: 0, negocios: [] });

function somarAoGrupo(g: GrupoForaDosMeses, p: NegocioPrevisto) {
  g.qtd += 1;
  g.totalCents += p.mensalCents;
  g.ponderadoCents += p.ponderadoCents;
  g.negocios.push(p);
}

const porPonderado = (a: NegocioPrevisto, b: NegocioPrevisto) =>
  b.ponderadoCents - a.ponderadoCents || a.data.localeCompare(b.data);

export function calcularPrevisaoDeReceita(entrada: {
  negocios: NegocioDaPrevisao[];
  etapas: EtapaDoPainel[];
  /** Hoje, `YYYY-MM-DD` em São Paulo. */
  hoje: string;
  /** Quantos meses mostrar, a partir do mês de hoje. */
  meses?: number;
}): PrevisaoDeReceita {
  const { negocios, etapas, hoje } = entrada;
  const qtdMeses = entrada.meses ?? 6;
  const mesAtual = hoje.slice(0, 7);
  const etapaPorId = new Map(etapas.map((e) => [e.id, e]));

  const meses: MesDaPrevisao[] = Array.from({ length: qtdMeses }, (_, i) => ({
    mes: somarMeses(mesAtual, i),
    totalCents: 0,
    ponderadoCents: 0,
    unicoPonderadoCents: 0,
    ganhoCents: 0,
    ganhos: 0,
    negocios: [],
  }));
  const mesPorChave = new Map(meses.map((m) => [m.mes, m]));
  const depois = grupoVazio();
  const vencidos = grupoVazio();
  const semData = grupoVazio();
  let estimados = 0;

  for (const n of negocios) {
    if (n.status === "won") {
      const mes = n.closed_at ? mesPorChave.get(diaEmSaoPaulo(n.closed_at).slice(0, 7)) : undefined;
      if (mes) {
        mes.ganhoCents += valorDoNegocio(n);
        mes.ganhos += 1;
      }
      continue;
    }
    if (n.status !== "open") continue;

    const etapa = etapaPorId.get(n.stage_id);
    const chance = etapa?.win_probability ?? 0;
    const mensalCents = valorDoNegocio(n);
    const unicoCents = Number(n.proposal_activation_cents ?? 0);
    const base = {
      id: n.id,
      title: n.title,
      account_id: n.account_id,
      etapa: etapa?.name ?? "—",
      chance,
      mensalCents,
      ponderadoCents: Math.round((mensalCents * chance) / 100),
      unicoCents,
    };

    if (n.expected_close_date) {
      const previsto: NegocioPrevisto = { ...base, data: n.expected_close_date, estimada: false };
      if (n.expected_close_date < hoje) {
        somarAoGrupo(vencidos, previsto);
        continue;
      }
      const mes = mesPorChave.get(n.expected_close_date.slice(0, 7));
      if (mes) {
        mes.totalCents += mensalCents;
        mes.ponderadoCents += previsto.ponderadoCents;
        mes.unicoPonderadoCents += Math.round((unicoCents * chance) / 100);
        mes.negocios.push(previsto);
      } else somarAoGrupo(depois, previsto);
      continue;
    }

    const dias = diasRestantesPelasEtapas(n, etapas, hoje);
    if (dias == null) {
      somarAoGrupo(semData, { ...base, data: "", estimada: true });
      continue;
    }
    const previsto: NegocioPrevisto = { ...base, data: somarDias(hoje, dias), estimada: true };
    const mes = mesPorChave.get(previsto.data.slice(0, 7));
    if (mes) {
      estimados += 1;
      mes.totalCents += mensalCents;
      mes.ponderadoCents += previsto.ponderadoCents;
      mes.unicoPonderadoCents += Math.round((unicoCents * chance) / 100);
      mes.negocios.push(previsto);
    } else somarAoGrupo(depois, previsto);
  }

  for (const m of meses) m.negocios.sort(porPonderado);
  for (const g of [depois, vencidos, semData]) g.negocios.sort(porPonderado);
  return { meses, depois, vencidos, semData, estimados };
}

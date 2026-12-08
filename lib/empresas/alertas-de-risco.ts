/**
 * ALERTAS DE RISCO DO NEGÓCIO — "o que pode fazer este negócio escapar".
 *
 * Função pura, como `painel-comercial.ts`: quem carrega é o quadro do funil e o
 * painel gerencial; aqui só se decide. Os dois lugares chamam ESTA função, para
 * o card e o painel dizerem a mesma coisa sobre o mesmo negócio.
 *
 * Complementa — não repete — o radar de "esfriando" (`lib/leads/risk-radar.ts`),
 * que olha o silêncio do cliente. Aqui são os sinais de negócio B2B que o
 * Salesforce chama de inspeção do funil:
 *
 *  - PARADO NA ETAPA: mais dias na etapa do que o prazo dela (2× = grave).
 *  - FECHAMENTO VENCIDO: a data prevista passou e o negócio segue aberto.
 *  - FECHAMENTO REMARCADO: a data prevista mudou 2 vezes ou mais (3+ = grave).
 *    Conta só remarcação — preencher a data pela primeira vez não conta.
 *  - UM SÓ CONTATO: negócio adiantado (chance da etapa ≥ 50%) com no máximo um
 *    contato na empresa. Se essa pessoa sair ou esfriar, o negócio para.
 *  - SEM PRÓXIMO PASSO: nenhuma tarefa pendente no negócio.
 */

import type { EtapaDoPainel } from "./painel-comercial";

export type TipoDeAlerta =
  | "parado"
  | "fechamento_vencido"
  | "fechamento_remarcado"
  | "um_contato"
  | "sem_proximo_passo";

export interface AlertaDeRisco {
  tipo: TipoDeAlerta;
  grave: boolean;
  texto: string;
}

export type NivelDeRisco = "alto" | "medio" | null;

export interface NegocioDoAlerta {
  stage_id: string;
  status: string;
  created_at: string;
  stage_changed_at?: string | null;
  expected_close_date?: string | null;
}

export interface SinaisDoNegocio {
  /** Há ao menos uma tarefa pendente/em andamento no negócio. */
  temTarefaAberta: boolean;
  /** Contatos da empresa do negócio; `null` quando não há empresa vinculada. */
  contatosNaEmpresa: number | null;
  /** Quantas vezes a data prevista de fechamento foi remarcada. */
  remarcacoes: number;
}

/** Chance da etapa a partir da qual um negócio conta como "adiantado". */
export const CHANCE_DE_NEGOCIO_ADIANTADO = 50;

const DIA_MS = 86_400_000;

function dataBr(dia: string): string {
  const [a, m, d] = dia.split("-");
  return `${d}/${m}/${a}`;
}

export function alertasDoNegocio(entrada: {
  negocio: NegocioDoAlerta;
  etapas: EtapaDoPainel[];
  sinais: SinaisDoNegocio;
  /** `YYYY-MM-DD` em São Paulo. */
  hoje: string;
  agora: number;
}): AlertaDeRisco[] {
  const { negocio: n, etapas, sinais, hoje, agora } = entrada;
  if (n.status !== "open") return [];
  const etapa = etapas.find((e) => e.id === n.stage_id);
  const alertas: AlertaDeRisco[] = [];

  if (n.expected_close_date && n.expected_close_date < hoje) {
    alertas.push({
      tipo: "fechamento_vencido",
      grave: true,
      texto: `Fechamento previsto venceu em ${dataBr(n.expected_close_date)}`,
    });
  }

  const prazo = etapa?.expected_duration_hours ? Math.ceil(etapa.expected_duration_hours / 24) : null;
  const dias = Math.max(0, Math.floor((agora - Date.parse(n.stage_changed_at ?? n.created_at)) / DIA_MS));
  if (prazo != null && dias > prazo) {
    alertas.push({
      tipo: "parado",
      grave: dias > prazo * 2,
      texto: `Parado há ${dias} dias na etapa (prazo: ${prazo})`,
    });
  }

  if (sinais.remarcacoes >= 2) {
    alertas.push({
      tipo: "fechamento_remarcado",
      grave: sinais.remarcacoes >= 3,
      texto: `Fechamento remarcado ${sinais.remarcacoes} vezes`,
    });
  }

  if (
    sinais.contatosNaEmpresa != null &&
    sinais.contatosNaEmpresa <= 1 &&
    (etapa?.win_probability ?? 0) >= CHANCE_DE_NEGOCIO_ADIANTADO
  ) {
    alertas.push({
      tipo: "um_contato",
      grave: false,
      texto: sinais.contatosNaEmpresa === 0 ? "Nenhum contato na empresa" : "Só 1 contato na empresa",
    });
  }

  if (!sinais.temTarefaAberta) {
    alertas.push({ tipo: "sem_proximo_passo", grave: false, texto: "Sem próximo passo (nenhuma tarefa)" });
  }

  return alertas.sort((a, b) => Number(b.grave) - Number(a.grave));
}

/**
 * Alto: algum alerta grave, ou três ou mais juntos. Médio: algum alerta.
 * "Sem próximo passo" sozinho não chega a médio — é o estado de quase todo
 * negócio recém-criado e, sozinho, viraria ruído no quadro inteiro.
 */
export function nivelDeRisco(alertas: AlertaDeRisco[]): NivelDeRisco {
  if (alertas.some((a) => a.grave) || alertas.length >= 3) return "alto";
  if (alertas.some((a) => a.tipo !== "sem_proximo_passo")) return "medio";
  return null;
}

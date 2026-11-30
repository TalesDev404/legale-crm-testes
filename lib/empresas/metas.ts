/**
 * Metas e desempenho do time comercial, por trimestre. Funções PURAS.
 *
 * A meta é guardada (`sales_goals`); o REALIZADO é sempre calculado:
 *   - mensalidade ganha: soma do valor dos negócios ganhos no trimestre
 *     (mensalidade das propostas, senão o valor manual do card);
 *   - negócios ganhos;
 *   - reuniões: atividades de reunião, apresentação ou visita registradas;
 *   - propostas: propostas emitidas no trimestre (qualquer situação, menos rascunho);
 *   - follow-ups: as demais atividades (e-mail, ligação, WhatsApp…).
 * A PREVISÃO da mensalidade é o ganho + o pipeline ponderado (valor × chance da
 * etapa) dos negócios abertos da pessoa — o mesmo critério do painel.
 */


export function inicioDoTrimestre(data: Date): string {
  const mes = Math.floor(data.getUTCMonth() / 3) * 3 + 1;
  return `${data.getUTCFullYear()}-${String(mes).padStart(2, "0")}-01`;
}

export function trimestreSeguinte(inicio: string, passo: number): string {
  const [a, m] = inicio.split("-").map(Number) as [number, number];
  const total = a * 12 + (m - 1) + passo * 3;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-01`;
}

export function rotuloDoTrimestre(inicio: string): string {
  const [a, m] = inicio.split("-").map(Number) as [number, number];
  return `${Math.floor((m - 1) / 3) + 1}º trimestre de ${a}`;
}

export function ehInicioDeTrimestre(valor: string): boolean {
  return /^\d{4}-(01|04|07|10)-01$/.test(valor);
}

/** Fração do trimestre já decorrida (0–1), para comparar ritmo com meta. */
export function fracaoDecorrida(inicio: string, agora: number): number {
  const ini = Date.parse(`${inicio}T03:00:00Z`);
  const fim = Date.parse(`${trimestreSeguinte(inicio, 1)}T03:00:00Z`);
  return Math.min(1, Math.max(0, (agora - ini) / (fim - ini)));
}

export interface MetaDaPessoa {
  user_id: string;
  target_won_mrr_cents: number | null;
  target_won_deals: number | null;
  target_meetings: number | null;
  target_proposals: number | null;
}

export interface NegocioDasMetas {
  owner_user_id: string | null;
  status: string;
  closed_at: string | null;
  stage_id: string;
  proposal_monthly_cents: number | null;
  value_cents: number | null;
}

export interface AtividadeDasMetas {
  performed_by_user_id: string | null;
  channel: string;
  performed_at: string;
}

export interface PropostaDasMetas {
  created_by: string | null;
  issue_date: string;
  status: string;
}

export interface Desempenho {
  user_id: string;
  mrrGanhoCents: number;
  ganhos: number;
  reunioes: number;
  propostas: number;
  followups: number;
  ponderadoAbertoCents: number;
  previsaoMrrCents: number;
}

const CANAIS_DE_REUNIAO = new Set(["reuniao", "apresentacao", "visita"]);

const valor = (n: Pick<NegocioDasMetas, "proposal_monthly_cents" | "value_cents">) =>
  n.proposal_monthly_cents ?? n.value_cents ?? 0;

export function calcularDesempenho(entrada: {
  pessoas: string[];
  negocios: NegocioDasMetas[];
  chancePorEtapa: ReadonlyMap<string, number | null>;
  atividades: AtividadeDasMetas[];
  propostas: PropostaDasMetas[];
  inicio: string;
}): Desempenho[] {
  const ini = Date.parse(`${entrada.inicio}T03:00:00Z`);
  const fim = Date.parse(`${trimestreSeguinte(entrada.inicio, 1)}T03:00:00Z`);
  const noPeriodo = (iso: string | null) => {
    if (!iso) return false;
    const t = Date.parse(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
    return t >= ini && t < fim;
  };

  return entrada.pessoas.map((id) => {
    const meus = entrada.negocios.filter((n) => n.owner_user_id === id);
    const ganhos = meus.filter((n) => n.status === "won" && noPeriodo(n.closed_at));
    const mrrGanhoCents = ganhos.reduce((s, n) => s + valor(n), 0);
    const ponderadoAbertoCents = Math.round(
      meus
        .filter((n) => n.status === "open")
        .reduce((s, n) => s + (valor(n) * (entrada.chancePorEtapa.get(n.stage_id) ?? 0)) / 100, 0),
    );
    const minhas = entrada.atividades.filter((a) => a.performed_by_user_id === id && noPeriodo(a.performed_at));
    const reunioes = minhas.filter((a) => CANAIS_DE_REUNIAO.has(a.channel)).length;
    return {
      user_id: id,
      mrrGanhoCents,
      ganhos: ganhos.length,
      reunioes,
      followups: minhas.length - reunioes,
      propostas: entrada.propostas.filter(
        (p) => p.created_by === id && p.status !== "rascunho" && noPeriodo(p.issue_date),
      ).length,
      ponderadoAbertoCents,
      previsaoMrrCents: mrrGanhoCents + ponderadoAbertoCents,
    };
  });
}

/** Situação de um indicador contra a meta, considerando o ritmo do trimestre. */
export function ritmo(realizado: number, meta: number | null, decorrido: number): "sem_meta" | "batida" | "no_ritmo" | "atras" {
  if (!meta) return "sem_meta";
  if (realizado >= meta) return "batida";
  return realizado >= meta * decorrido * 0.9 ? "no_ritmo" : "atras";
}


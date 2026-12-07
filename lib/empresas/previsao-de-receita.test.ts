import { describe, expect, it } from "vitest";

import type { EtapaDoPainel } from "./painel-comercial";
import {
  calcularPrevisaoDeReceita,
  diasRestantesPelasEtapas,
  somarMeses,
  type NegocioDaPrevisao,
} from "./previsao-de-receita";

const etapa = (
  id: string,
  position: number,
  win_probability: number,
  horas: number | null,
  extra: Partial<EtapaDoPainel> = {},
): EtapaDoPainel => ({
  id,
  name: id,
  position,
  is_archived: false,
  is_won: false,
  is_lost: false,
  win_probability,
  expected_duration_hours: horas,
  ...extra,
});

// Prazos: proposta 7 dias, negociação 10 dias. Ganho/perdido não contam.
const ETAPAS = [
  etapa("proposta", 1, 60, 168),
  etapa("negociacao", 2, 80, 240),
  etapa("ganho", 3, 100, null, { is_won: true }),
  etapa("perdido", 4, 0, null, { is_lost: true }),
];

const HOJE = "2026-12-07";

const negocio = (extra: Partial<NegocioDaPrevisao>): NegocioDaPrevisao => ({
  id: "n",
  title: "Negócio",
  status: "open",
  stage_id: "proposta",
  account_id: null,
  created_at: "2026-12-07T15:00:00Z",
  closed_at: null,
  stage_changed_at: "2026-12-07T15:00:00Z",
  expected_close_date: null,
  proposal_monthly_cents: null,
  proposal_activation_cents: null,
  value_cents: 100_000,
  ...extra,
});

describe("somarMeses", () => {
  it("vira o ano", () => {
    expect(somarMeses("2026-12", 1)).toBe("2027-01");
    expect(somarMeses("2026-11", 14)).toBe("2028-01");
    expect(somarMeses("2026-01", 0)).toBe("2026-01");
  });
});

describe("diasRestantesPelasEtapas", () => {
  it("soma o que falta da etapa atual e o prazo das seguintes", () => {
    // Entrou na proposta há 3 dias: faltam 4 + 10 da negociação.
    const n = negocio({ stage_changed_at: "2026-12-04T15:00:00Z" });
    expect(diasRestantesPelasEtapas(n, ETAPAS, HOJE)).toBe(14);
  });

  it("etapa estourada não dá prazo negativo: conta só as seguintes", () => {
    const n = negocio({ stage_changed_at: "2026-11-01T15:00:00Z" });
    expect(diasRestantesPelasEtapas(n, ETAPAS, HOJE)).toBe(10);
  });

  it("sem prazo em alguma etapa do caminho não há estimativa", () => {
    const etapas = [etapa("proposta", 1, 60, null), etapa("negociacao", 2, 80, 240)];
    expect(diasRestantesPelasEtapas(negocio({}), etapas, HOJE)).toBeNull();
  });

  it("etapa desconhecida não há estimativa", () => {
    expect(diasRestantesPelasEtapas(negocio({ stage_id: "x" }), ETAPAS, HOJE)).toBeNull();
  });
});

describe("calcularPrevisaoDeReceita", () => {
  it("põe cada negócio no mês da data informada, ponderado pela chance da etapa", () => {
    const r = calcularPrevisaoDeReceita({
      negocios: [
        negocio({ id: "a", expected_close_date: "2026-12-20", value_cents: 100_000 }),
        negocio({ id: "b", stage_id: "negociacao", expected_close_date: "2027-02-10", proposal_monthly_cents: 200_000 }),
      ],
      etapas: ETAPAS,
      hoje: HOJE,
    });
    expect(r.meses.map((m) => m.mes)).toEqual([
      "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05",
    ]);
    expect(r.meses[0]).toMatchObject({ totalCents: 100_000, ponderadoCents: 60_000 });
    expect(r.meses[1]).toMatchObject({ totalCents: 0, ponderadoCents: 0 });
    // A mensalidade da proposta vence o valor manual do card.
    expect(r.meses[2]).toMatchObject({ totalCents: 200_000, ponderadoCents: 160_000 });
    expect(r.estimados).toBe(0);
  });

  it("sem data informada, estima pelos prazos e marca como estimada", () => {
    // Proposta (7) + negociação (10) a partir de hoje = 24/12.
    const r = calcularPrevisaoDeReceita({ negocios: [negocio({})], etapas: ETAPAS, hoje: HOJE });
    expect(r.meses[0]?.negocios).toEqual([
      expect.objectContaining({ data: "2026-12-24", estimada: true, ponderadoCents: 60_000 }),
    ]);
    expect(r.estimados).toBe(1);
  });

  it("data informada vencida vai para 'vencidos', não para o mês atual", () => {
    const r = calcularPrevisaoDeReceita({
      negocios: [negocio({ expected_close_date: "2026-12-01" })],
      etapas: ETAPAS,
      hoje: HOJE,
    });
    expect(r.vencidos).toMatchObject({ qtd: 1, totalCents: 100_000, ponderadoCents: 60_000 });
    expect(r.meses[0]?.totalCents).toBe(0);
  });

  it("fechamento hoje ainda conta no mês, não como vencido", () => {
    const r = calcularPrevisaoDeReceita({
      negocios: [negocio({ expected_close_date: HOJE })],
      etapas: ETAPAS,
      hoje: HOJE,
    });
    expect(r.vencidos.qtd).toBe(0);
    expect(r.meses[0]?.totalCents).toBe(100_000);
  });

  it("depois do horizonte vai para 'depois'; sem prazo para estimar vai para 'sem data'", () => {
    const semPrazo = [etapa("proposta", 1, 60, null)];
    const r1 = calcularPrevisaoDeReceita({
      negocios: [negocio({ expected_close_date: "2027-09-01" })],
      etapas: ETAPAS,
      hoje: HOJE,
    });
    expect(r1.depois.qtd).toBe(1);
    const r2 = calcularPrevisaoDeReceita({ negocios: [negocio({})], etapas: semPrazo, hoje: HOJE });
    expect(r2.semData).toMatchObject({ qtd: 1, totalCents: 100_000 });
  });

  it("ganhos entram no mês em que fecharam, pelo dia de São Paulo", () => {
    const r = calcularPrevisaoDeReceita({
      negocios: [
        // 01/12 01:00 UTC ainda é 30/11 em São Paulo: fica fora do mês.
        negocio({ id: "g1", status: "won", stage_id: "ganho", closed_at: "2026-12-01T01:00:00Z" }),
        negocio({ id: "g2", status: "won", stage_id: "ganho", closed_at: "2026-12-03T15:00:00Z", proposal_monthly_cents: 50_000 }),
        negocio({ id: "p", status: "lost", stage_id: "perdido", expected_close_date: "2026-12-20" }),
      ],
      etapas: ETAPAS,
      hoje: HOJE,
    });
    expect(r.meses[0]).toMatchObject({ ganhos: 1, ganhoCents: 50_000, totalCents: 0 });
  });

  it("valor único das propostas entra ponderado, à parte da mensalidade", () => {
    const r = calcularPrevisaoDeReceita({
      negocios: [negocio({ expected_close_date: "2026-12-20", proposal_activation_cents: 300_000 })],
      etapas: ETAPAS,
      hoje: HOJE,
    });
    expect(r.meses[0]).toMatchObject({ totalCents: 100_000, unicoPonderadoCents: 180_000 });
  });

  it("negócios do mês vêm do maior ponderado para o menor", () => {
    const r = calcularPrevisaoDeReceita({
      negocios: [
        negocio({ id: "menor", expected_close_date: "2026-12-20", value_cents: 10_000 }),
        negocio({ id: "maior", expected_close_date: "2026-12-21", value_cents: 90_000 }),
      ],
      etapas: ETAPAS,
      hoje: HOJE,
      meses: 1,
    });
    expect(r.meses).toHaveLength(1);
    expect(r.meses[0]?.negocios.map((n) => n.id)).toEqual(["maior", "menor"]);
  });
});

import { describe, expect, it } from "vitest";

import type { EtapaDoPainel } from "./painel-comercial";
import {
  alertasDoNegocio,
  nivelDeRisco,
  type NegocioDoAlerta,
  type SinaisDoNegocio,
} from "./alertas-de-risco";

const etapa = (id: string, win_probability: number, horas: number | null): EtapaDoPainel => ({
  id,
  name: id,
  position: 1,
  is_archived: false,
  is_won: false,
  is_lost: false,
  win_probability,
  expected_duration_hours: horas,
});

// Contato: 20% e 3 dias. Proposta: 60% e 7 dias.
const ETAPAS = [etapa("contato", 20, 72), etapa("proposta", 60, 168)];
const HOJE = "2026-12-07";
const AGORA = Date.parse("2026-12-07T15:00:00Z");

const negocio = (extra: Partial<NegocioDoAlerta> = {}): NegocioDoAlerta => ({
  stage_id: "contato",
  status: "open",
  created_at: "2026-12-06T15:00:00Z",
  stage_changed_at: "2026-12-06T15:00:00Z",
  expected_close_date: null,
  ...extra,
});

const OK: SinaisDoNegocio = { temTarefaAberta: true, contatosNaEmpresa: 3, remarcacoes: 0 };

const tipos = (n: NegocioDoAlerta, sinais: Partial<SinaisDoNegocio> = {}) =>
  alertasDoNegocio({ negocio: n, etapas: ETAPAS, sinais: { ...OK, ...sinais }, hoje: HOJE, agora: AGORA }).map(
    (a) => `${a.tipo}${a.grave ? "!" : ""}`,
  );

describe("alertasDoNegocio", () => {
  it("negócio em dia não tem alerta", () => {
    expect(tipos(negocio())).toEqual([]);
  });

  it("negócio fechado não tem alerta, mesmo com tudo atrasado", () => {
    expect(tipos(negocio({ status: "won", expected_close_date: "2026-01-01" }), { temTarefaAberta: false })).toEqual([]);
  });

  it("parado além do prazo da etapa; o dobro do prazo é grave", () => {
    expect(tipos(negocio({ stage_changed_at: "2026-12-03T15:00:00Z" }))).toEqual(["parado"]);
    expect(tipos(negocio({ stage_changed_at: "2026-11-30T15:00:00Z" }))).toEqual(["parado!"]);
    // Sem prazo configurado não há como estar parado.
    expect(
      alertasDoNegocio({
        negocio: negocio({ stage_changed_at: "2026-01-01T15:00:00Z" }),
        etapas: [etapa("contato", 20, null)],
        sinais: OK,
        hoje: HOJE,
        agora: AGORA,
      }),
    ).toEqual([]);
  });

  it("fechamento previsto vencido é grave; hoje ainda não venceu", () => {
    expect(tipos(negocio({ expected_close_date: "2026-12-06" }))).toEqual(["fechamento_vencido!"]);
    expect(tipos(negocio({ expected_close_date: HOJE }))).toEqual([]);
  });

  it("remarcado 2 vezes alerta; 3 é grave", () => {
    expect(tipos(negocio(), { remarcacoes: 1 })).toEqual([]);
    expect(tipos(negocio(), { remarcacoes: 2 })).toEqual(["fechamento_remarcado"]);
    expect(tipos(negocio(), { remarcacoes: 3 })).toEqual(["fechamento_remarcado!"]);
  });

  it("um só contato só pesa em negócio adiantado e com empresa", () => {
    expect(tipos(negocio(), { contatosNaEmpresa: 1 })).toEqual([]);
    expect(tipos(negocio({ stage_id: "proposta" }), { contatosNaEmpresa: 1 })).toEqual(["um_contato"]);
    expect(tipos(negocio({ stage_id: "proposta" }), { contatosNaEmpresa: 0 })).toEqual(["um_contato"]);
    expect(tipos(negocio({ stage_id: "proposta" }), { contatosNaEmpresa: 2 })).toEqual([]);
    expect(tipos(negocio({ stage_id: "proposta" }), { contatosNaEmpresa: null })).toEqual([]);
  });

  it("sem tarefa pendente = sem próximo passo; graves vêm primeiro", () => {
    expect(tipos(negocio({ expected_close_date: "2026-12-01" }), { temTarefaAberta: false })).toEqual([
      "fechamento_vencido!",
      "sem_proximo_passo",
    ]);
  });
});

describe("nivelDeRisco", () => {
  const a = (tipo: string, grave = false) => ({ tipo, grave, texto: "" }) as never;
  it("sem alertas ou só sem próximo passo não marca o card", () => {
    expect(nivelDeRisco([])).toBeNull();
    expect(nivelDeRisco([a("sem_proximo_passo")])).toBeNull();
  });
  it("algum alerta = médio; grave ou três juntos = alto", () => {
    expect(nivelDeRisco([a("parado")])).toBe("medio");
    expect(nivelDeRisco([a("parado", true)])).toBe("alto");
    expect(nivelDeRisco([a("parado"), a("um_contato"), a("sem_proximo_passo")])).toBe("alto");
  });
});

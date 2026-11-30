import { describe, expect, it } from "vitest";

import { calcularRadar, type EmpresaDoRadar, type EntradaDoRadar } from "./radar";
import { alternarRotina, lerConfiguracao } from "./rotinas";

const AGORA = Date.parse("2026-11-27T12:00:00Z");
const diasAtras = (d: number) => new Date(AGORA - d * 86_400_000).toISOString();
const dataEm = (d: number) => new Date(AGORA + d * 86_400_000).toISOString().slice(0, 10);

function empresa(p: Partial<EmpresaDoRadar> & { id: string }): EmpresaDoRadar {
  return {
    name: `Empresa ${p.id}`,
    lifecycle: "cliente",
    client_kind: "escritorio",
    follow_up_every_days: 30,
    next_follow_up_on: null,
    contract_signed: true,
    pays_legale: true,
    renewal_date: null,
    health_override: null,
    contracted_modules: [],
    commercial_owner_user_id: "u-com",
    cs_owner_user_id: "u-cs",
    ...p,
  };
}

function entrada(p: Partial<EntradaDoRadar>): EntradaDoRadar {
  return {
    empresas: [],
    ultimoContato: new Map(),
    propostas: [],
    negocios: [],
    etapas: [],
    tarefasAbertas: [],
    dispensas: [],
    agora: AGORA,
    ...p,
  };
}

describe("radar de oportunidades", () => {
  it("renovação em até 90 dias aparece; com negócio de renovação aberto, não", () => {
    const e = empresa({ id: "a", renewal_date: dataEm(40) });
    const contato = new Map([["a", diasAtras(5)]]);
    const sinais = calcularRadar(entrada({ empresas: [e], ultimoContato: contato }));
    expect(sinais.map((s) => s.tipo)).toEqual(["renovacao"]);
    expect(sinais[0]!.motivo).toContain("40 dias");
    expect(sinais[0]!.responsavelId).toBe("u-cs");

    const comRenovacao = calcularRadar(
      entrada({
        empresas: [e],
        ultimoContato: contato,
        negocios: [
          {
            id: "n",
            title: "Renovação",
            status: "open",
            stage_id: "s",
            account_id: "a",
            owner_user_id: null,
            created_at: diasAtras(1),
            stage_changed_at: null,
            custom_fields: { tipo_negocio: "renovacao" },
          },
        ],
      }),
    );
    expect(comRenovacao.filter((s) => s.tipo === "renovacao")).toHaveLength(0);
  });

  it("renovação a 120 dias ainda não aparece", () => {
    const sinais = calcularRadar(
      entrada({ empresas: [empresa({ id: "a", renewal_date: dataEm(120) })], ultimoContato: new Map([["a", diasAtras(1)]]) }),
    );
    expect(sinais).toHaveLength(0);
  });

  it("cliente esfriando: saúde baixa e 60+ dias sem contato; prospect nunca", () => {
    const fria = empresa({ id: "f", pays_legale: false, contract_signed: false });
    const prospect = empresa({ id: "p", lifecycle: "prospect" });
    const sinais = calcularRadar(
      entrada({ empresas: [fria, prospect], ultimoContato: new Map([["f", diasAtras(90)]]) }),
    );
    expect(sinais.map((s) => s.chave)).toEqual(["cliente_esfriando:f"]);
    expect(sinais[0]!.acao).toEqual({ tipo: "tarefa", titulo: "Ligar para Empresa f (cliente esfriando)" });
  });

  it("cliente esfriando some quando já há tarefa aberta para a empresa", () => {
    const fria = empresa({ id: "f", pays_legale: false, contract_signed: false });
    const sinais = calcularRadar(
      entrada({
        empresas: [fria],
        ultimoContato: new Map([["f", diasAtras(90)]]),
        tarefasAbertas: [{ lead_id: null, proposal_id: null, account_id: "f" }],
      }),
    );
    expect(sinais).toHaveLength(0);
  });

  it("módulo dos parecidos: exige 3+ clientes do mesmo tipo e 30%; ignora quem já negocia", () => {
    const comBi = ["1", "2", "3"].map((id) => empresa({ id, contracted_modules: ["bi"] }));
    const semBi = ["4", "5", "6"].map((id) => empresa({ id }));
    const contato = new Map([...comBi, ...semBi].map((e) => [e.id, diasAtras(1)]));
    const negociando = {
      id: "n6",
      title: "Upsell BI",
      status: "open",
      stage_id: "s",
      account_id: "6",
      owner_user_id: null,
      created_at: diasAtras(1),
      stage_changed_at: null,
      custom_fields: { modulos_interesse: ["bi"] },
    };
    const sinais = calcularRadar(entrada({ empresas: [...comBi, ...semBi], ultimoContato: contato, negocios: [negociando] }));
    expect(sinais.map((s) => s.chave).sort()).toEqual(["modulo_dos_parecidos:4:bi", "modulo_dos_parecidos:5:bi"]);
    expect(sinais[0]!.motivo).toContain("50%");

    // Só 2 usam: não generaliza.
    const poucos = calcularRadar(entrada({ empresas: [...comBi.slice(0, 2), ...semBi], ultimoContato: contato }));
    expect(poucos).toHaveLength(0);
  });

  it("proposta sem resposta: 7+ dias, até 180; some com tarefa ou negócio fechado", () => {
    const base = {
      client_name: "Escritório X",
      status: "enviada",
      valid_until: dataEm(10),
      account_id: null,
      lead_id: null,
      created_by: "u-1",
    };
    const propostas = [
      { ...base, id: "p-nova", issue_date: diasAtras(3).slice(0, 10) },
      { ...base, id: "p-ok", issue_date: diasAtras(10).slice(0, 10) },
      { ...base, id: "p-velha", issue_date: diasAtras(400).slice(0, 10) },
      { ...base, id: "p-tarefa", issue_date: diasAtras(10).slice(0, 10) },
      { ...base, id: "p-perdida", issue_date: diasAtras(10).slice(0, 10), lead_id: "lost" },
    ];
    const sinais = calcularRadar(
      entrada({
        propostas,
        tarefasAbertas: [{ lead_id: null, proposal_id: "p-tarefa", account_id: null }],
        negocios: [
          {
            id: "lost",
            title: "x",
            status: "lost",
            stage_id: "s",
            account_id: null,
            owner_user_id: null,
            created_at: diasAtras(30),
            stage_changed_at: null,
            custom_fields: {},
          },
        ],
      }),
    );
    expect(sinais.map((s) => s.chave)).toEqual(["proposta_sem_resposta:p-ok"]);
    expect(sinais[0]!.responsavelId).toBe("u-1");
  });

  it("negócio parado: além do prazo e sem tarefa", () => {
    const etapas = [{ id: "s1", name: "Proposta enviada", expected_duration_hours: 7 * 24 }];
    const n = (id: string, dias: number) => ({
      id,
      title: `Negócio ${id}`,
      status: "open",
      stage_id: "s1",
      account_id: null,
      owner_user_id: "u-dono",
      created_at: diasAtras(100),
      stage_changed_at: diasAtras(dias),
      custom_fields: {},
    });
    const sinais = calcularRadar(
      entrada({
        etapas,
        negocios: [n("dentro", 5), n("parado", 10), n("muito", 20), n("comTarefa", 20)],
        tarefasAbertas: [{ lead_id: "comTarefa", proposal_id: null, account_id: null }],
      }),
    );
    expect(sinais.map((s) => s.chave)).toEqual(["negocio_parado:muito:s1", "negocio_parado:parado:s1"]);
    expect(sinais[0]!.prioridade).toBe(1);
  });

  it("dispensa com prazo esconde até a data; vencida, o alerta volta; nula esconde de vez", () => {
    const e = empresa({ id: "a", renewal_date: dataEm(40) });
    const contato = new Map([["a", diasAtras(1)]]);
    const chave = `renovacao:a:${dataEm(40)}`;
    const com = (dismissed_until: string | null) =>
      calcularRadar(entrada({ empresas: [e], ultimoContato: contato, dispensas: [{ signal_key: chave, dismissed_until }] }));
    expect(com(dataEm(10))).toHaveLength(0);
    expect(com(dataEm(-1))).toHaveLength(1);
    expect(com(null)).toHaveLength(0);
  });
});

describe("configuração das rotinas", () => {
  it("lê settings vazio como tudo desligado", () => {
    const c = lerConfiguracao({});
    expect(Object.values(c.regras).every((r) => !r.ativa && r.desde === null)).toBe(true);
    expect(c.ultimaExecucao).toBeNull();
  });

  it("ligar grava o 'desde'; desligar mantém; religar recomeça", () => {
    let c = lerConfiguracao(null);
    c = alternarRotina(c, "ganho_abre_implantacao", true, "2026-11-01T00:00:00.000Z");
    expect(c.regras.ganho_abre_implantacao).toEqual({ ativa: true, desde: "2026-11-01T00:00:00.000Z" });
    c = alternarRotina(c, "ganho_abre_implantacao", false, "2026-11-10T00:00:00.000Z");
    expect(c.regras.ganho_abre_implantacao).toEqual({ ativa: false, desde: "2026-11-01T00:00:00.000Z" });
    c = alternarRotina(c, "ganho_abre_implantacao", true, "2026-11-20T00:00:00.000Z");
    expect(c.regras.ganho_abre_implantacao.desde).toBe("2026-11-20T00:00:00.000Z");
  });

  it("ignora lixo no jsonb (ativa precisa ser booleano verdadeiro)", () => {
    const c = lerConfiguracao({ legale_rotinas: { regras: { negocio_parado: { ativa: "sim", desde: 3 } } } });
    expect(c.regras.negocio_parado).toEqual({ ativa: false, desde: null });
  });
});

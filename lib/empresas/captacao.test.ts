import { describe, expect, it } from "vitest";

import {
  ehRobo,
  faixaDaNota,
  notaDeAderencia,
  pedidoDoSiteSchema,
  responsavelSugerido,
  telefoneE164,
} from "./captacao";
import { lerConfigDaCaptacao, TOKEN_VALIDO, novoToken } from "./captacao-servidor";
import {
  calcularDesempenho,
  ehInicioDeTrimestre,
  fracaoDecorrida,
  inicioDoTrimestre,
  ritmo,
  rotuloDoTrimestre,
  trimestreSeguinte,
} from "./metas";

const base = { email: "ana@escritorio.adv.br", phone: null, client_kind: null, team_size: null, state: null, modules: [], how_found: null };

describe("nota de aderência", () => {
  it("pedido completo de escritório médio, indicado, em UF com clientes, chega a 100", () => {
    const r = notaDeAderencia(
      {
        ...base,
        phone: "11 99999-0000",
        client_kind: "escritorio",
        team_size: "21-50",
        state: "SP",
        modules: ["legale", "bi"],
        how_found: "indicacao",
      },
      { ufsComClientes: new Set(["SP"]) },
    );
    expect(r.nota).toBe(100);
    expect(r.motivos[0]).toEqual({ pontos: 30, texto: "Time jurídico: 21 a 50 pessoas" });
  });

  it("e-mail pessoal não soma; pedido mínimo fica baixo", () => {
    const r = notaDeAderencia({ ...base, email: "ana@gmail.com" }, { ufsComClientes: new Set() });
    expect(r.nota).toBe(0);
    expect(faixaDaNota(r.nota)).toBe("baixa");
  });

  it("UF sem cliente não soma; faixas alta/média", () => {
    const r = notaDeAderencia({ ...base, state: "AC", team_size: "6-20" }, { ufsComClientes: new Set(["SP"]) });
    expect(r.motivos.map((m) => m.texto)).toEqual(["Time jurídico: 6 a 20 pessoas", "E-mail corporativo"]);
    expect(faixaDaNota(35)).toBe("media");
    expect(faixaDaNota(60)).toBe("alta");
  });
});

describe("formulário público", () => {
  it("valida o obrigatório e normaliza e-mail", () => {
    const ok = pedidoDoSiteSchema.parse({ name: "Ana", email: " ANA@X.COM.BR ", company_name: "Silva Advogados" });
    expect(ok.email).toBe("ana@x.com.br");
    expect(ok.modules).toEqual([]);
    expect(pedidoDoSiteSchema.safeParse({ name: "Ana", email: "x", company_name: "S" }).success).toBe(false);
    expect(pedidoDoSiteSchema.safeParse({ name: "Ana", email: "a@b.co", company_name: "Silva", modules: ["xpto"] }).success).toBe(false);
  });

  it("armadilha de robô", () => {
    expect(ehRobo({ site_url: "http://spam" })).toBe(true);
    expect(ehRobo({ site_url: null })).toBe(false);
    expect(ehRobo({ site_url: "  " })).toBe(false);
  });

  it("telefone vira E.164 ou nulo", () => {
    expect(telefoneE164("(11) 99999-0000")).toBe("+5511999990000");
    expect(telefoneE164("+55 21 3333-4444")).toBe("+552133334444");
    expect(telefoneE164("123")).toBeNull();
  });

  it("responsável sugerido: quem tem menos negócios abertos", () => {
    expect(responsavelSugerido(["a", "b"], new Map([["a", 5], ["b", 2]]))).toBe("b");
    expect(responsavelSugerido(["a", "b"], new Map())).toBe("a");
    expect(responsavelSugerido([], new Map())).toBeNull();
  });

  it("config da captação ignora token malformado", () => {
    const t = novoToken();
    expect(TOKEN_VALIDO.test(t)).toBe(true);
    expect(lerConfigDaCaptacao({ legale_captacao: { token: t, agendamento_tipo_id: "x" } })).toEqual({
      token: t,
      agendamentoTipoId: "x",
    });
    expect(lerConfigDaCaptacao({ legale_captacao: { token: "curto" } }).token).toBeNull();
    expect(lerConfigDaCaptacao(null)).toEqual({ token: null, agendamentoTipoId: null });
  });
});

describe("metas", () => {
  it("trimestres", () => {
    expect(inicioDoTrimestre(new Date("2026-11-30T12:00:00Z"))).toBe("2026-10-01");
    expect(trimestreSeguinte("2026-10-01", 1)).toBe("2027-01-01");
    expect(trimestreSeguinte("2026-01-01", -1)).toBe("2025-10-01");
    expect(rotuloDoTrimestre("2026-10-01")).toBe("4º trimestre de 2026");
    expect(ehInicioDeTrimestre("2026-04-01")).toBe(true);
    expect(ehInicioDeTrimestre("2026-05-01")).toBe(false);
    expect(fracaoDecorrida("2026-10-01", Date.parse("2026-11-15T15:00:00Z"))).toBeCloseTo(0.5, 1);
  });

  it("realizado e previsão por pessoa", () => {
    const [d] = calcularDesempenho({
      pessoas: ["u"],
      inicio: "2026-10-01",
      chancePorEtapa: new Map([["s-neg", 75]]),
      negocios: [
        { owner_user_id: "u", status: "won", closed_at: "2026-10-20T12:00:00Z", stage_id: "g", proposal_monthly_cents: 100_00, value_cents: null },
        { owner_user_id: "u", status: "won", closed_at: "2026-09-20T12:00:00Z", stage_id: "g", proposal_monthly_cents: 999_00, value_cents: null },
        { owner_user_id: "u", status: "open", closed_at: null, stage_id: "s-neg", proposal_monthly_cents: null, value_cents: 200_00 },
        { owner_user_id: "outro", status: "won", closed_at: "2026-10-20T12:00:00Z", stage_id: "g", proposal_monthly_cents: 50_00, value_cents: null },
      ],
      atividades: [
        { performed_by_user_id: "u", channel: "apresentacao", performed_at: "2026-10-05T12:00:00Z" },
        { performed_by_user_id: "u", channel: "email", performed_at: "2026-10-06T12:00:00Z" },
        { performed_by_user_id: "u", channel: "ligacao", performed_at: "2026-12-31T12:00:00Z" },
        { performed_by_user_id: "u", channel: "reuniao", performed_at: "2027-01-02T12:00:00Z" },
      ],
      propostas: [
        { created_by: "u", issue_date: "2026-11-01", status: "enviada" },
        { created_by: "u", issue_date: "2026-11-02", status: "rascunho" },
      ],
    });
    expect(d).toMatchObject({
      mrrGanhoCents: 100_00,
      ganhos: 1,
      reunioes: 1,
      followups: 2,
      propostas: 1,
      ponderadoAbertoCents: 150_00,
      previsaoMrrCents: 250_00,
    });
  });

  it("ritmo contra a meta", () => {
    expect(ritmo(5, null, 0.5)).toBe("sem_meta");
    expect(ritmo(10, 10, 0.5)).toBe("batida");
    expect(ritmo(5, 10, 0.5)).toBe("no_ritmo");
    expect(ritmo(2, 10, 0.5)).toBe("atras");
  });
});
